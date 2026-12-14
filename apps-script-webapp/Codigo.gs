/**
 * Codigo.gs
 * Controlador principal de la Web App de Google Apps Script.
 * Expone la interfaz gráfica (doGet) y las funciones RPC para el cliente (google.script.run).
 */

/**
 * Punto de entrada HTTP para la Web App.
 */
function doGet(e) {
  const template = HtmlService.createTemplateFromFile('Index');
  return template.evaluate()
    .setTitle('Axteroid Dmarts | Cruce SKU x SKU & Descalces')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Función auxiliar para incluir archivos parciales (CSS, JS) en plantillas HTML.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * RPC: Busca facturas recibidas en Axteroid con filtros.
 */
function apiSearchInvoices(filters) {
  try {
    filters = filters || {};

    // Si viene una consulta de proveedor por texto libre no resuelta en el cliente
    if (filters.supplier_name_query && !filters.tax_id) {
      const resolved = resolverProveedorBackend(filters.supplier_name_query);
      if (resolved && resolved.rut) {
        filters.tax_id = resolved.rut;
        filters.matched_supplier_name = resolved.nombre;
      }
    }

    const data = searchAxteroidDocs(filters);

    return {
      success: true,
      data: data,
      matched_supplier: filters.matched_supplier_name || null
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Busca una Orden de Compra (PO) en BigQuery y rastrea todas sus facturas asociadas en Axteroid.
 * Devuelve tanto los datos de la OC (BigQuery) como el listado de facturas vinculadas (Axteroid).
 * @param {string} poNumber Número de Orden de Compra (ej: 'PO517979', '517979', 'PO521257')
 * @param {string} workspace Tenant de Axteroid opcional
 */
function apiSearchPoWithInvoices(poNumber, workspace) {
  try {
    if (!poNumber) {
      return { success: false, error: 'Número de Orden de Compra o Folio no proporcionado.' };
    }

    const ws = workspace || AXTEROID_CONFIG.DEFAULT_WORKSPACE;
    const cleanInput = poNumber.toString().trim().toUpperCase().replace(/\s+/g, '');

    // 0. Si el usuario ingresó un folio de factura directo de 7 a 9 dígitos (ej: 105275609, 22586659)
    let initialDoc = null;
    let resolvedPoFromDoc = null;
    const isDirectFolio = !cleanInput.startsWith('PO') && !cleanInput.startsWith('OC') && /^\d{7,9}$/.test(cleanInput);
    if (isDirectFolio) {
      try {
        const docRes = searchAxteroidDocs({ serial: cleanInput, workspace: ws });
        if (docRes && docRes.results && docRes.results.length > 0) {
          initialDoc = docRes.results[0];
          resolvedPoFromDoc = initialDoc.order_reference;
        }
      } catch (e) {
        Logger.log('Aviso consultando folio directo en Axteroid: ' + e.message);
      }
    }

    const targetPoStr = resolvedPoFromDoc || cleanInput;
    const baseDigits = (typeof extraerPoBaseDigits === 'function')
      ? (extraerPoBaseDigits(targetPoStr) || normalizePo(targetPoStr))
      : ((targetPoStr.match(/(?:PO|OC|0+)?([3-58]\d{5})/) || [])[1] || normalizePo(targetPoStr));
    const rawDigits = baseDigits || normalizePo(cleanInput);
    const formattedPo = 'PO' + baseDigits;

    // 1. Consultar Orden de Compra en BigQuery
    let poData = null;
    try {
      poData = getPurchaseOrderItems(formattedPo);
    } catch (e) {
      Logger.log('Error consultando BigQuery para PO ' + formattedPo + ': ' + e.message);
    }

    // 2. Buscar facturas asociadas en Axteroid usando la búsqueda especializada de PO con metadatos
    let axRes = null;
    try {
      axRes = searchAxteroidDocsByPo(baseDigits, ws, {
        supplier_tax_id: (poData && poData.supplier_tax_id) || (initialDoc && initialDoc.supplier_tax_id),
        supplier_name: (poData && poData.supplier_name) || (initialDoc && initialDoc.supplier_name),
        warehouse_name: poData && poData.warehouse_name,
        po_date: poData && poData.created_at,
        invoice_numbers: poData && poData.invoice_numbers
      });
    } catch (e) {
      Logger.log('Error consultando Axteroid para facturas de PO ' + baseDigits + ': ' + e.message);
    }

    let invoicesList = (axRes && axRes.results) ? axRes.results : [];

    // Si initialDoc fue encontrado y no está en invoicesList, agregarlo
    if (initialDoc && !invoicesList.some(inv => String(inv.serial) === String(initialDoc.serial))) {
      invoicesList.unshift(initialDoc);
    }

    // Fallback: Si no se encontraron facturas en vivo en Axteroid, verificar catálogo local de facturas de CD36
    if (invoicesList.length === 0) {
      invoicesList = getFacturasLocalesPorPo(baseDigits || cleanInput);
    }

    // Si poData se obtuvo de BigQuery, mantener sus items dinámicos

    // 3. Determinar RUT y Condición de Aforo del Proveedor (consolidando Sheets + sap_report_3wm)
    let supplierTaxId = (poData && poData.supplier_tax_id) || (invoicesList[0] && invoicesList[0].supplier_tax_id) || '';
    let supplierName = (poData && poData.supplier_name) || (invoicesList[0] && invoicesList[0].supplier_name) || 'Proveedor';
    const sap3wm = (poData && poData.sap_3wm && poData.sap_3wm.found) ? poData.sap_3wm : null;
    
    let aforoInfo = (poData && poData.aforo_info) ? Object.assign({}, poData.aforo_info) : null;
    if (supplierTaxId) {
      try {
        const sheetAforo = obtenerCondicionAforoProveedor(supplierTaxId);
        if (sheetAforo) aforoInfo = Object.assign({}, sheetAforo, aforoInfo || {});
      } catch (e) {}
    }
    if ((!aforoInfo || !aforoInfo.category_manager) && supplierName && typeof CATALOGO_AFOROS_MEMORIA_32 !== 'undefined') {
      const sNameNorm = supplierName.toLowerCase();
      const match = CATALOGO_AFOROS_MEMORIA_32.find(c => sNameNorm.includes(c.proveedor.toLowerCase().slice(0, 8)) || c.proveedor.toLowerCase().includes(sNameNorm.slice(0, 8)));
      if (match) {
        aforoInfo = Object.assign({}, match, aforoInfo || {});
        if (!supplierTaxId || supplierTaxId === '-') supplierTaxId = match.rut;
      }
    }

    const sapMontoAforo = Math.round(
      Number(sap3wm && sap3wm.monto_aforo) ||
      Number(aforoInfo && (aforoInfo.monto_retenido_aforo || aforoInfo.monto_aforo || aforoInfo.monto_aforado)) ||
      0
    );
    const sapDocAforo = (sap3wm && sap3wm.documento_aforo) || (aforoInfo && aforoInfo.documento_aforo) || null;
    const sapStatusAforo = (sap3wm && sap3wm.status_aforo) || (aforoInfo && aforoInfo.status_aforo) || null;

    if (aforoInfo || sap3wm) {
      aforoInfo = Object.assign({}, aforoInfo || {}, {
        aplica_aforo: Boolean((aforoInfo && aforoInfo.aplica_aforo) || sapMontoAforo > 0 || sapDocAforo),
        monto_aforo: sapMontoAforo,
        monto_aforado: sapMontoAforo,
        monto_retenido_aforo: sapMontoAforo,
        documento_aforo: sapDocAforo,
        status_aforo: sapStatusAforo
      });
    }

    let condicionAforo = (aforoInfo && aforoInfo.condicion_aforo) 
      ? (aforoInfo.category_manager ? `${aforoInfo.condicion_aforo} (${aforoInfo.category_manager})` : aforoInfo.condicion_aforo)
      : 'NO AFORADO POR SOLICITUD DE COMERCIAL';
    if (sapStatusAforo && !condicionAforo.includes(sapStatusAforo)) {
      condicionAforo = `${condicionAforo} | SAP 3WM: ${sapStatusAforo}${sapDocAforo ? ' (Doc ' + sapDocAforo + ')' : ''}`;
    }

    // 4. Formatear cada factura vinculada con la PO
    const formattedInvoices = invoicesList.map((doc, idx) => {
      const rawNet = parseMontoClean(doc.amount_net);
      const rawTot = parseMontoClean(doc.amount_total);
      const neto = rawNet > 0 ? rawNet : (rawTot > 0 ? Math.round(rawTot / 1.19) : 0);
      const total = rawTot > 0 ? rawTot : Math.round(neto * 1.19);
      const isNc = Boolean(doc.is_nc || (doc.type === 'CL61' || doc.type === 'NC' || String(doc.type || '').includes('61')));

      let docItems = doc.items || [];
      let docPoData = poData;

      return {
        folio: String(doc.serial),
        proveedor: doc.supplier_name || supplierName,
        rut: normalizarRut(doc.supplier_tax_id || supplierTaxId || '-'),
        fecha: (doc.date || doc.issued_date || '').slice(0, 10),
        monto_neto: Number(neto) || 0,
        monto_total: Number(total) || 0,
        impuesto_interno: axImpuestoInterno(doc),
        monto_referencia_oc: Number(neto) || 0,
        oc_asociada: (poData && poData.po_order_id) || formattedPo,
        po_number: (poData && poData.po_order_id) || formattedPo,
        aforo_tipo: isNc ? 'NOTA DE CRÉDITO (DTE 61)' : condicionAforo,
        monto_aforo: sapMontoAforo,
        documento_aforo: sapDocAforo,
        status_aforo: sapStatusAforo,
        almacen: (poData && poData.warehouse_name) || 'CH_36_CD_Chile (Sociedad 6202)',
        ax_doc_id: doc.id || ('local_' + doc.serial),
        order_reference: doc.order_reference || formattedPo,
        tipo_dte: doc.type || (isNc ? 'CL61' : 'CL33'),
        tipo_documento: isNc ? 'Nota de Crédito' : 'Factura Electrónica',
        es_nc: isNc,
        nc_cod_ref: isNc ? String(doc.nc_cod_ref || '') : '',
        nc_ref_folios: isNc ? (doc.nc_ref_folios || []) : [],
        nc_match: isNc ? (doc.nc_match || '') : '',
        items: docItems,
        po_data: docPoData
      };
    });

    // 5. Totales agregados de OC y Facturas Asociadas (fuente única: BigQuery + Axteroid en vivo)
    let totalOcOrdenado = (poData && poData.items && poData.items.length > 0)
      ? poData.items.reduce((sum, it) => sum + (Number(it.amt_ordered_lc || (it.quantity_ordered * it.cost_unit_lc)) || 0), 0)
      : 0;
    let totalOcRecepcionado = (poData && poData.items && poData.items.length > 0)
      ? poData.items.reduce((sum, it) => sum + (Number(it.amt_delivered_lc || (it.quantity_delivered * it.cost_unit_lc)) || 0), 0)
      : 0;

    if ((!totalOcOrdenado || !totalOcRecepcionado) && poData && (poData.total_ordenado_neto || poData.amt_ordered_lc || poData.total_recepcionado_neto || poData.amt_delivered_lc)) {
      if (!totalOcOrdenado) totalOcOrdenado = Number(poData.total_ordenado_neto || poData.amt_ordered_lc) || 0;
      if (!totalOcRecepcionado) totalOcRecepcionado = Number(poData.total_recepcionado_neto || poData.amt_delivered_lc) || 0;
      if (!supplierName || supplierName === 'Proveedor') supplierName = poData.supplier_name || supplierName;
      if (!supplierTaxId || supplierTaxId === '-') supplierTaxId = poData.supplier_tax_id || '-';
    }

    // Efecto de cada NC según CodRef (1 anula la factura referenciada, 2 no afecta montos, 3 descuenta)
    // TotalFacturadoNeto = FacturasNeto − NcsNeto
    const efectoTotales = aplicarEfectoNc(formattedInvoices);
    const totalFacturasNeto = efectoTotales.facturasNeto;
    const totalNcsNeto = efectoTotales.ncsNeto;
    const totalFacturasTotal = efectoTotales.facturasTotal;
    const totalNcsTotal = efectoTotales.ncsTotal;
    const totalFacturadoNeto = efectoTotales.totalFacturadoNeto;
    const totalFacturadoTotal = efectoTotales.totalFacturadoTotal;
    const facturasActivas = formattedInvoices.filter(f => !f.es_nc && !f.anulada);

    // Asignar recepcionado y calcular Dif ML individual para cada factura y nota de crédito
    formattedInvoices.forEach(f => {
      let recBodega = 0;
      if (f.es_nc) {
        // Para una Nota de Crédito con CodRef 3, representa una deducción directa de costo/discrepancia
        f.recepcionado_bodega = 0;
        f.diferencia_ml = f.efecto_nc === 'DESCUENTA' ? -Math.round(f.monto_neto + Number(f.impuesto_interno || 0)) : 0;
        f.dif_ml = f.diferencia_ml;
      } else if (f.anulada) {
        // Factura anulada por NC (CodRef 1): no participa del cruce
        f.recepcionado_bodega = 0;
        f.diferencia_ml = 0;
        f.dif_ml = 0;
      } else {
        if (facturasActivas.length === 1) {
          recBodega = totalOcRecepcionado;
        } else if (totalFacturasNeto > 0) {
          recBodega = Math.round(totalOcRecepcionado * (f.monto_neto / totalFacturasNeto));
        }
        f.recepcionado_bodega = recBodega;
        f.diferencia_ml = Math.round(f.monto_neto + Number(f.impuesto_interno || 0) - recBodega);
        f.dif_ml = f.diferencia_ml;
      }
    });

    // REGLA 2: Para el cálculo de la diferencia en moneda local, el monto de referencia de la Orden de Compra debe corresponder a la suma de los montos netos de las facturas menos Notas de Crédito
    // Facturado y recepcionado se comparan con impuesto interno en ambos lados (el recepcionado de BigQuery lo incluye)
    const montoReferenciaOc = totalFacturadoNeto > 0 ? efectoTotales.totalFacturadoComparable : totalOcOrdenado;

    // REGLA 3: El sistema debe mostrar la diferencia en moneda local reflejando la discrepancia real entre el monto facturado (neteado de NCs) y el recepcionado
    const diferenciaMlCalculada = Math.round(montoReferenciaOc - totalOcRecepcionado);

    return {
      success: true,
      po_number: (poData && poData.po_order_id) || formattedPo,
      po_found: poData ? poData.po_found : (formattedInvoices.length > 0),
      po_data: poData,
      invoices: formattedInvoices,
      total_invoices: formattedInvoices.length,
      total_facturas_neto: totalFacturasNeto,
      total_ncs_neto: totalNcsNeto,
      total_ncs_total: totalNcsTotal,
      total_ncs_count: formattedInvoices.filter(f => f.es_nc).length,
      total_facturado_neto: totalFacturadoNeto,
      total_facturado_total: totalFacturadoTotal,
      total_impuesto_interno_neto: efectoTotales.impuestoInternoNeto,
      total_facturado_comparable: efectoTotales.totalFacturadoComparable,
      monto_referencia_oc: montoReferenciaOc,
      total_oc_ordenado: montoReferenciaOc,
      total_oc_ordenado_nominal: totalOcOrdenado,
      total_oc_recepcionado: totalOcRecepcionado,
      diferencia_preliminar_clp: diferenciaMlCalculada,
      diferencia_ml: diferenciaMlCalculada,
      dif_ml: diferenciaMlCalculada,
      descalce_neto_clp: diferenciaMlCalculada,
      descalce_bruto_clp: Math.round(efectoTotales.facturasComparable - totalOcRecepcionado),
      dif_ml_neta: diferenciaMlCalculada,
      dif_ml_bruta: Math.round(efectoTotales.facturasComparable - totalOcRecepcionado),
      supplier_name: supplierName,
      supplier_tax_id: supplierTaxId,
      warehouse_name: (poData && poData.warehouse_name) || 'CH_36_CD_Chile',
      condicion_aforo: condicionAforo,
      monto_aforo: sapMontoAforo,
      monto_aforado: sapMontoAforo,
      monto_retenido_aforo: sapMontoAforo,
      documento_aforo: sapDocAforo,
      status_aforo: sapStatusAforo,
      aforo_info: aforoInfo,
      sap_3wm: (poData && poData.sap_3wm) || null
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Buscador Universal en Vivo para Paso 1.
 * Maneja transparentemente:
 * 1. Órdenes de Compra (ej: 521534, PO521534, 517979, 521257, 4500892341)
 * 2. Folios DTE (ej: 105275609, 284719, 22586659, 784110)
 * 3. Nombres de proveedor (ej: Embonor, Coca-Cola, Carozzi, Nestlé, Bimbo, Ideal, Agrosuper)
 * 4. RUT de proveedor (ej: 93281000-K, 93.281.000-K, 96.505.760-4)
 */
function apiUniversalSearch(query, workspace) {
  try {
    if (!query || !query.toString().trim()) {
      return { success: true, count: 0, invoices: [] };
    }

    const ws = workspace || AXTEROID_CONFIG.DEFAULT_WORKSPACE;
    const rawQuery = query.toString().trim();
    const cleanUpper = rawQuery.toUpperCase().replace(/\s+/g, '');
    const rawDigits = cleanUpper.replace(/^PO/i, '').replace(/^OC/i, '').replace(/^ORDEN/i, '').replace(/^0+/, '').trim();
    const cleanRut = rawQuery.replace(/[^0-9kK]/g, '').toUpperCase();

    // 1. Si parece una PO o Folio o número de 5 a 10 dígitos (ej: 521534, PO521534, 524064, 105275609)
    const isPoOrNumeric = /^PO/i.test(cleanUpper) || /^OC/i.test(cleanUpper) || /^\d{5,10}$/.test(rawDigits);

    if (isPoOrNumeric) {
      const poRes = apiSearchPoWithInvoices(rawQuery, ws);
      if (poRes && poRes.success) {
        if (poRes.invoices && poRes.invoices.length > 0) {
          return poRes;
        }
        if (poRes.po_found) {
          return poRes;
        }
      }
    }

    // 2. Si no dio resultados por PO o es una búsqueda por Proveedor / RUT
    const filters = {};
    if (/^\d{7,9}$/.test(rawQuery)) {
      filters.serial = rawQuery;
    } else if (cleanRut.length >= 7 && cleanRut.length <= 9 && (rawQuery.includes('-') || rawQuery.includes('.'))) {
      filters.tax_id = axRutConGuion(cleanRut); // Axteroid solo acepta el RUT con guion
    } else if (/^\d{5,7}$/.test(rawDigits)) {
      filters.raw_number = rawDigits;
      filters.order_reference = rawDigits.padStart(10, '0');
    } else {
      filters.supplier_name_query = rawQuery;
    }

    const invRes = apiSearchInvoices(filters);
    if (invRes && invRes.success && invRes.data && invRes.data.results && invRes.data.results.length > 0) {
      const invoices = invRes.data.results.map(doc => {
        const rawNet = parseMontoClean(doc.amount_net);
        const rawTot = parseMontoClean(doc.amount_total);
        const neto = rawNet > 0 ? rawNet : (rawTot > 0 ? Math.round(rawTot / 1.19) : 0);
        const total = rawTot > 0 ? rawTot : Math.round(neto * 1.19);
        return {
          folio: String(doc.serial),
          proveedor: doc.supplier_name || invRes.matched_supplier || 'Proveedor Axteroid',
          rut: normalizarRut(doc.supplier_tax_id || filters.tax_id || '-'),
          fecha: (doc.date || '').slice(0, 10),
          monto_neto: neto,
          monto_total: total,
          impuesto_interno: axImpuestoInterno(doc),
          oc_asociada: doc.order_reference || 'S/OC',
          aforo_tipo: 'AXTEROID DTE EN VIVO',
          almacen: 'CH_36_CD_Chile (Sociedad 6202)',
          items: [],
          ax_doc_id: doc.id
        };
      });

      invoices.sort((a, b) => (parseInt(String(a.folio).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b.folio).replace(/\D/g, ''), 10) || 0));

      const first = invoices[0];
      const poRef = (first && first.oc_asociada && !first.oc_asociada.includes('PENDIENTE') && first.oc_asociada !== 'S/OC')
        ? (first.oc_asociada.startsWith('PO') ? first.oc_asociada : 'PO' + first.oc_asociada.replace(/^0+/, ''))
        : '';

      let poData = null;
      if (poRef) {
        try { poData = getPurchaseOrderItems(poRef); } catch (e) {}
      }

      const totFacNeto = invoices.reduce((s, f) => s + f.monto_neto, 0);
      const totFacTotal = invoices.reduce((s, f) => s + f.monto_total, 0);
      const totOcOrd = (poData && poData.items) ? poData.items.reduce((s, it) => s + (it.amt_ordered_lc || (it.quantity_ordered * it.cost_unit_lc)), 0) : 0;
      const totOcRec = (poData && poData.items) ? poData.items.reduce((s, it) => s + (it.amt_delivered_lc || (it.quantity_delivered * it.cost_unit_lc)), 0) : 0;
      
      // REGLA 2: El monto de referencia de la OC corresponde a la suma de montos netos de las facturas que se están cruzando
      const totFacImpuesto = invoices.reduce((s, f) => s + (f.impuesto_interno || 0), 0);
      const montoRefOc = totFacNeto > 0 ? (totFacNeto + totFacImpuesto) : totOcOrd;
      // REGLA 3: Dif ML refleja la discrepancia real entre facturado y recepcionado
      const difMlCalculada = Math.round(montoRefOc - totOcRec);

      // Calcular recepcionado y Dif ML por factura individual
      invoices.forEach(f => {
        let recBodega = 0;
        if (invoices.length === 1) {
          recBodega = totOcRec;
        } else if (totFacNeto > 0) {
          recBodega = Math.round(totOcRec * (f.monto_neto / totFacNeto));
        }
        f.recepcionado_bodega = recBodega;
        f.diferencia_ml = Math.round(f.monto_neto + (f.impuesto_interno || 0) - recBodega);
        f.dif_ml = f.diferencia_ml;
        f.monto_referencia_oc = f.monto_neto;
      });

      const uSap3wm = (poData && poData.sap_3wm && poData.sap_3wm.found) ? poData.sap_3wm : null;
      const uMontoAforo = Math.round(Number(uSap3wm && uSap3wm.monto_aforo) || Number(poData && poData.monto_aforo) || 0);
      const uDocAforo = (uSap3wm && uSap3wm.documento_aforo) || (poData && poData.documento_aforo) || null;
      const uStatusAforo = (uSap3wm && uSap3wm.status_aforo) || (poData && poData.status_aforo) || null;

      return {
        success: true,
        po_found: !!(poData && poData.po_order_id),
        po_number: poRef || (rawDigits ? ('PO' + rawDigits) : ''),
        supplier_name: first.proveedor,
        supplier_tax_id: first.rut,
        warehouse_name: (poData && poData.warehouse_name) || 'CH_36_CD_Chile (Sociedad 6202)',
        condicion_aforo: first.aforo_tipo,
        monto_aforo: uMontoAforo,
        monto_aforado: uMontoAforo,
        monto_retenido_aforo: uMontoAforo,
        documento_aforo: uDocAforo,
        status_aforo: uStatusAforo,
        aforo_info: (poData && poData.aforo_info) || null,
        sap_3wm: uSap3wm,
        invoices: invoices,
        total_invoices: invoices.length,
        total_facturado_neto: totFacNeto,
        total_facturado_total: totFacTotal,
        total_impuesto_interno_neto: totFacImpuesto,
        total_facturado_comparable: totFacNeto + totFacImpuesto,
        monto_referencia_oc: montoRefOc,
        total_oc_ordenado: montoRefOc,
        total_oc_ordenado_nominal: totOcOrd,
        total_oc_recepcionado: totOcRec,
        diferencia_preliminar_clp: difMlCalculada,
        diferencia_ml: difMlCalculada,
        dif_ml: difMlCalculada,
        po_data: poData
      };
    }

    // 3. Fallback de facturas locales si no se encontró en Axteroid
    const locales = getFacturasLocalesPorPo(rawDigits || rawQuery);
    if (locales && locales.length > 0) {
      const invoices = locales.map(doc => {
        const rawNet = parseMontoClean(doc.amount_net);
        const rawTot = parseMontoClean(doc.amount_total);
        const neto = rawNet > 0 ? rawNet : (rawTot > 0 ? Math.round(rawTot / 1.19) : 0);
        return {
          folio: String(doc.serial),
          proveedor: doc.supplier_name,
          rut: normalizarRut(doc.supplier_tax_id || '-'),
          fecha: (doc.date || '').slice(0, 10),
          monto_neto: neto,
          monto_total: rawTot > 0 ? rawTot : Math.round(neto * 1.19),
          oc_asociada: doc.order_reference,
          aforo_tipo: 'CATÁLOGO LOCAL PRECARGADO',
          almacen: 'CH_36_CD_Chile (Sociedad 6202)',
          items: [],
          ax_doc_id: doc.id
        };
      });
      invoices.sort((a, b) => (parseInt(String(a.folio).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b.folio).replace(/\D/g, ''), 10) || 0));

      return {
        success: true,
        po_found: false,
        po_number: rawDigits ? ('PO' + rawDigits) : (invoices[0].oc_asociada || ''),
        supplier_name: invoices[0].proveedor,
        supplier_tax_id: invoices[0].rut,
        warehouse_name: 'CH_36_CD_Chile (Sociedad 6202)',
        condicion_aforo: 'CATÁLOGO LOCAL',
        invoices: invoices,
        total_invoices: invoices.length,
        total_facturado_neto: invoices.reduce((s, f) => s + f.monto_neto, 0),
        total_facturado_total: invoices.reduce((s, f) => s + f.monto_total, 0),
        total_oc_ordenado: 0,
        total_oc_recepcionado: 0,
        diferencia_preliminar_clp: 0,
        diferencia_ml: 0,
        po_data: null
      };
    }

    return {
      success: true,
      invoices: [],
      total_invoices: 0,
      query: rawQuery,
      message: 'No se encontraron facturas ni órdenes de compra para el criterio ingresado.'
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Ejecuta la conciliación SKU x SKU de una PO consolidando todas sus facturas asociadas.
 * Especial para casos de múltiples facturas para una misma OC (ej: Carozzi PO517979).
 */
function apiConsolidateAndReconcilePo(poNumber, workspace) {
  try {
    const ws = workspace || AXTEROID_CONFIG.DEFAULT_WORKSPACE;
    const searchRes = apiSearchPoWithInvoices(poNumber, ws);
    if (!searchRes.success) throw new Error(searchRes.error);
    if (!searchRes.invoices || searchRes.invoices.length === 0) {
      throw new Error(`No se encontraron facturas asociadas para la Orden de Compra ${poNumber}.`);
    }

    let poData = searchRes.po_data || getPurchaseOrderItems(poNumber);
    if (!poData || !poData.po_found) {
      throw new Error(`La Orden de Compra ${poNumber} no se encontró en BigQuery.`);
    }

    // Recolectar todos los ítems de las facturas asociadas
    const allItems = [];
    const erroresXml = [];
    const sinDetalle = [];
    searchRes.invoices.forEach(inv => {
      // Facturas anuladas por NC (CodRef 1) y NC sin efecto en montos (CodRef 1 y 2) no entran al cruce SKU x SKU
      if (inv.anulada || (inv.es_nc && inv.efecto_nc && inv.efecto_nc !== 'DESCUENTA')) return;
      let items = inv.items || [];
      if (items.length === 0 && inv.ax_doc_id && !inv.ax_doc_id.startsWith('local_')) {
        try {
          const xml = fetchAxteroidXml(inv.ax_doc_id, ws);
          const parsed = parseDteXml(xml);
          items = parsed.items || [];
        } catch (e) {
          Logger.log('Aviso obteniendo XML de ' + inv.ax_doc_id + ': ' + e.message);
          erroresXml.push(`${inv.folio || inv.ax_doc_id}: ${e.message}`);
        }
      }
      const isNc = Boolean(inv.es_nc || inv.tipo_dte === 'CL61' || inv.tipo_dte === 'NC' || String(inv.tipo_dte || '').includes('61'));
      const mult = isNc ? -1 : 1;

      // Si la Nota de Crédito no tiene ítems desglosados en el XML (ej: descuento o corrección global), generar ítem de deducción
      if (isNc && items.length === 0 && Number(inv.monto_neto || 0) > 0) {
        items = [{
          codigo: 'NC-' + inv.folio,
          tipo_codigo: 'INT1',
          descripcion: `Deducción por Nota de Crédito Folio ${inv.folio}`,
          cantidad_facturada: 1,
          unidad_medida: 'UN',
          precio_facturado: Number(inv.monto_neto),
          monto_facturado: Number(inv.monto_neto)
        }];
      }

      if (items.length === 0) sinDetalle.push(String(inv.folio || inv.ax_doc_id));

      items.forEach(it => {
        allItems.push({
          linea: allItems.length + 1,
          codigo: it.codigo,
          tipo_codigo: it.tipo_codigo || 'INT1',
          descripcion: it.descripcion,
          descripcion_adicional: `${isNc ? 'Nota de Crédito' : 'Factura'} Folio ${inv.folio}`,
          cantidad_facturada: mult * Number(it.cantidad_facturada || 0),
          unidad_medida: it.unidad_medida || 'UN',
          precio_facturado: Number(it.precio_facturado || 0),
          monto_facturado: mult * Number(it.monto_facturado || (it.cantidad_facturada * it.precio_facturado)),
          factura_origen: (isNc ? 'NC ' : '') + inv.folio,
          es_nc: isNc
        });
      });
    });

    // No se sintetizan líneas desde la OC: una factura sin detalle debe detener el cruce, no dar "conforme".
    if (sinDetalle.length > 0) {
      throw new Error(`No se pudo obtener el detalle de ${sinDetalle.length} documento(s) (${sinDetalle.join(', ')}); el cruce consolidado quedaría incompleto.` +
        (erroresXml.length ? ` Detalle: ${erroresXml.join(' | ')}` : ''));
    }

    // Consolidar ítems por SKU antes del cruce para que cada SKU tenga 1 fila única en la reconciliación (Hoja 1)
    const groupedItemsMap = new Map();
    allItems.forEach(it => {
      const k = String(it.codigo || it.descripcion || '').trim().toUpperCase();
      if (!groupedItemsMap.has(k)) {
        groupedItemsMap.set(k, {
          linea: groupedItemsMap.size + 1,
          codigo: it.codigo,
          tipo_codigo: it.tipo_codigo || 'INT1',
          descripcion: it.descripcion,
          descripcion_adicional: it.descripcion_adicional,
          cantidad_facturada: Number(it.cantidad_facturada || 0),
          unidad_medida: it.unidad_medida || 'UN',
          precio_facturado: Number(it.precio_facturado || 0),
          monto_facturado: Number(it.monto_facturado || (it.cantidad_facturada * it.precio_facturado)),
          factura_origen: it.factura_origen,
          facturas: it.factura_origen ? [it.factura_origen] : []
        });
      } else {
        const exist = groupedItemsMap.get(k);
        exist.cantidad_facturada += Number(it.cantidad_facturada || 0);
        exist.monto_facturado += Number(it.monto_facturado || (it.cantidad_facturada * it.precio_facturado));
        if (exist.cantidad_facturada > 0 && exist.monto_facturado > 0) {
          exist.precio_facturado = exist.monto_facturado / exist.cantidad_facturada;
        }
        if (it.factura_origen && !exist.facturas.includes(it.factura_origen)) {
          exist.facturas.push(it.factura_origen);
          exist.descripcion_adicional = `Facturas ${exist.facturas.join(', ')}`;
        }
      }
    });

    const consolidatedItemsList = Array.from(groupedItemsMap.values());

    const ncsCount = searchRes.invoices.filter(f => f.es_nc).length;
    const facturasCount = searchRes.invoices.length - ncsCount;
    const folioConsolidado = ncsCount > 0
      ? `Consolidado (${facturasCount} Facturas + ${ncsCount} NCs Deducidas: ${searchRes.invoices.map(f => (f.es_nc ? 'NC ' : '') + f.folio).join(', ')})`
      : `Consolidado (${searchRes.invoices.length} Facturas: ${searchRes.invoices.map(f => f.folio).join(', ')})`;

    const consolidatedInvoice = {
      folio: folioConsolidado,
      tipo_dte: ncsCount > 0 ? '33+61' : '33',
      fecha_emision: (searchRes.invoices[0] && searchRes.invoices[0].fecha) || '',
      emisor: {
        rut: searchRes.supplier_tax_id,
        razon_social: searchRes.supplier_name
      },
      totales: {
        neto: searchRes.total_facturado_neto,
        total: searchRes.total_facturado_total,
        impuesto_interno: searchRes.total_impuesto_interno_neto || 0
      },
      referencias: [{
        tipo: '801',
        folio: poData.po_order_id,
        is_po: true
      }],
      items: consolidatedItemsList,
      detalle_facturas: allItems.map(it => ({
        factura: it.factura_origen || '',
        codigo: it.codigo || '',
        descripcion: it.descripcion || '',
        unid_vta: it.unidad_medida || 'UN',
        cantidad: it.cantidad_facturada || 0,
        precio_unitario: it.precio_facturado || 0,
        valor_neto: it.monto_facturado || 0
      }))
    };

    const cruceResultado = ejecutarCruceSkuPorSku(consolidatedInvoice, poData);
    cruceResultado.detalle_facturas = consolidatedInvoice.detalle_facturas;

    return {
      success: true,
      data: {
        reconciliacion: cruceResultado,
        factura: consolidatedInvoice,
        po_info: poData,
        invoices_count: searchRes.invoices.length,
        invoices: searchRes.invoices
      }
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Resuelve un nombre o término de proveedor contra BigQuery y la Tabla de Aforos.
 */
function resolverProveedorBackend(query) {
  if (!query) return null;
  const cleanTerm = query.trim().replace(/'/g, "\\'");
  const cleanLower = cleanTerm.toLowerCase();
  const cleanDigits = cleanTerm.replace(/[^0-9kK]/g, '').toUpperCase();

  // 0. Mapeo rápido de alias frecuentes de proveedores críticos de Chile
  const ALIAS_PROVEEDORES_CHILE = [
    { aliases: ['andina', 'guallarauco', 'vital jugos', 'andina jugos'], rut: '91144000-8', nombre: 'Embotelladora Andina S.A.' },
    { aliases: ['embonor', 'coca cola embonor'], rut: '93281000-K', nombre: 'Coca-Cola Embonor S.A.' },
    { aliases: ['desa', 'dysa', 'distribucion y excelencia'], rut: '88725800-4', nombre: 'Distribución y Excelencia S.A. (Desa)' },
    { aliases: ['ccu', 'comercial ccu', 'cervecerias unidas', 'pisquera de chile'], rut: '99554560-8', nombre: 'Comercial CCU S.A.' },
    { aliases: ['carozzi', 'costa', 'ambrosoli', 'vivo'], rut: '96591040-9', nombre: 'Empresas Carozzi S.A.' },
    { aliases: ['nestle', 'purina'], rut: '90703000-8', nombre: 'Nestlé Chile S.A.' },
    { aliases: ['bimbo', 'ideal'], rut: '82623500-4', nombre: 'Ideal S.A. (Grupo Bimbo)' },
    { aliases: ['agrosuper', 'super pollo', 'la crianza', 'cecinas san jorge'], rut: '79984240-8', nombre: 'Agrosuper Comercializadora Ltda.' },
    { aliases: ['softys', 'cmpc', 'elite'], rut: '96529310-8', nombre: 'Softys Chile SpA' }
  ];

  for (let prov of ALIAS_PROVEEDORES_CHILE) {
    if (prov.aliases.some(a => cleanLower.includes(a))) {
      return {
        rut: prov.rut,
        nombre: prov.nombre
      };
    }
  }

  // 1. Memoria rápida local de los 32 proveedores oficiales de Chile (Cero latencia)
  if (typeof CATALOGO_AFOROS_MEMORIA_32 !== 'undefined') {
    const m = CATALOGO_AFOROS_MEMORIA_32.find(r => {
      const p = (r.proveedor || '').toLowerCase();
      const rutClean = (r.rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
      return p.includes(cleanLower) || (cleanDigits.length >= 7 && rutClean.includes(cleanDigits));
    });
    if (m && m.rut) {
      return {
        rut: m.rut.replace(/[^0-9kK]/g, '').toUpperCase(),
        nombre: m.proveedor
      };
    }
  }

  // 2. Intentar resolver en la Tabla de Aforos Chile
  try {
    const aforos = getAforosChileData();
    if (aforos && aforos.records && aforos.records.length > 0) {
      const match = aforos.records.find(r => {
        const p = (r.proveedor || '').toLowerCase();
        const rutClean = (r.rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
        return p.includes(cleanLower) || (cleanDigits.length >= 7 && rutClean.includes(cleanDigits));
      });
      if (match && match.rut) {
        return {
          rut: match.rut.replace(/[^0-9kK]/g, '').toUpperCase(),
          nombre: match.proveedor
        };
      }
    }
  } catch (e) {
    Logger.log('Error buscando proveedor en Aforos: ' + e.message);
  }

  // 3. Intentar resolver en BigQuery priorizando la tabla maestra `peya-bi-tools-pro.il_qcommerce.dim_vendor_product` (consulta parametrizada)
  const bqPatron = '%' + query.trim() + '%';
  const paramPatron = (typeof bqStringParam === 'function')
    ? [bqStringParam('patron', bqPatron)]
    : [{ name: 'patron', parameterType: { type: 'STRING' }, parameterValue: { value: bqPatron } }];

  try {
    const sqlVp = `
      SELECT DISTINCT
        vp.vendor_name as nombre,
        vp.vendor_rut as rut
      FROM \`peya-bi-tools-pro.il_qcommerce.dim_vendor_product\` vp
      WHERE vp.vendor_rut IS NOT NULL
        AND (
          LOWER(vp.vendor_name) LIKE LOWER(@patron)
          OR vp.vendor_rut LIKE @patron
        )
      LIMIT 1;
    `;
    const vpRes = executeBigQuerySql(sqlVp, null, paramPatron);
    if (vpRes && vpRes.length > 0 && vpRes[0].rut) {
      return {
        rut: vpRes[0].rut.replace(/[^0-9kK]/g, '').toUpperCase(),
        nombre: vpRes[0].nombre
      };
    }
  } catch (eVp) {
    Logger.log('Aviso buscando proveedor en dim_vendor_product: ' + eVp.message);
  }

  // 4. Respaldo en tabla origen legacy `peya-data-origins-pro.cl_dmarts.products_suppliers` (consulta parametrizada)
  try {
    const sql = `
      SELECT DISTINCT 
        s.supplier_name as nombre, 
        s.supplier_tax_id as rut
      FROM \`peya-data-origins-pro.cl_dmarts.products_suppliers\` ps,
      UNNEST(ps.suppliers) as s
      WHERE ps.country_code = 'cl'
        AND s.supplier_tax_id IS NOT NULL
        AND (
          LOWER(s.supplier_name) LIKE LOWER(@patron)
          OR s.supplier_tax_id LIKE @patron
        )
      LIMIT 1;
    `;
    const bqRes = executeBigQuerySql(sql, null, paramPatron);
    if (bqRes && bqRes.length > 0 && bqRes[0].rut) {
      return {
        rut: bqRes[0].rut.replace(/[^0-9kK]/g, '').toUpperCase(),
        nombre: bqRes[0].nombre
      };
    }
  } catch (e) {
    Logger.log('Error buscando proveedor en BigQuery: ' + e.message);
  }

  return null;
}

/**
 * RPC: Obtiene el XML y detalle parseado de una factura.
 */
function apiGetInvoiceXmlDetail(docId, workspace) {
  try {
    const xmlText = fetchAxteroidXml(docId, workspace);
    const parsed = parseDteXml(xmlText);
    return {
      success: true,
      data: parsed
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Obtiene el PDF oficial en base64 para previsualización o descarga.
 */
function apiGetInvoicePdf(docId, workspace) {
  try {
    const pdfData = fetchAxteroidPdfBase64(docId, workspace);
    return {
      success: true,
      data: pdfData
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Consulta la Orden de Compra en BigQuery.
 */
function apiGetPurchaseOrder(poNumber) {
  try {
    let poData = null;
    try {
      poData = getPurchaseOrderItems(poNumber);
    } catch (eBq) {
      Logger.log('Aviso getPurchaseOrderItems en BQ: ' + eBq.message);
    }

    return {
      success: true,
      data: poData
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC PRINCIPAL: Ejecuta el cruce integral SKU x SKU entre la factura en Axteroid y la OC en BigQuery.
 * @param {string} docId ID del documento en Axteroid
 * @param {string} manualPoNumber Opcional: Número de OC si se desea forzar una distinta a la de la factura
 * @param {string} workspace ID de workspace
 */
function apiRunInvoiceReconciliation(docId, manualPoNumber, workspace) {
  try {
    // Declarado antes de su primer uso (el catálogo local lo asigna más abajo)
    let poNumber = manualPoNumber;

    // 1. Obtener y parsear el XML de la factura desde Axteroid
    let invoiceData = null;
    let errorXml = null;
    try {
      const xmlText = fetchAxteroidXml(docId, workspace);
      invoiceData = parseDteXml(xmlText);
    } catch (eXml) {
      errorXml = eXml.message;
      Logger.log('Aviso obteniendo XML de ' + docId + ': ' + eXml.message);
    }

    // Si falló XML o no tiene ítems, recuperar desde catálogo local si existe
    if (!invoiceData || !invoiceData.items || invoiceData.items.length === 0) {
      const locales = (typeof getFacturasLocalesPorPo === 'function') ? getFacturasLocalesPorPo() : [];
      const matchDoc = locales.find(d => d.id === docId || String(d.serial) === String(docId));
      if (matchDoc && matchDoc.items && matchDoc.items.length > 0) {
        invoiceData = {
          folio: String(matchDoc.serial),
          tipo_dte: '33',
          fecha_emision: matchDoc.date || '',
          emisor: {
            rut: matchDoc.supplier_tax_id || '-',
            razon_social: matchDoc.supplier_name || 'Proveedor'
          },
          totales: {
            neto: matchDoc.amount_net,
            total: matchDoc.amount_total
          },
          referencias: [{ tipo: '801', folio: matchDoc.order_reference || '', is_po: true }],
          items: matchDoc.items
        };
        if (!manualPoNumber && matchDoc.order_reference) poNumber = matchDoc.order_reference;
      }
    }

    // 2. Determinar número de Orden de Compra
    if (!poNumber && invoiceData && invoiceData.referencias) {
      const poRef = invoiceData.referencias.find(r => r.is_po);
      if (poRef) {
        poNumber = poRef.folio;
      }
    }

    // 3. Consultar la OC en BigQuery
    let poData = null;
    if (poNumber) {
      try {
        poData = getPurchaseOrderItems(poNumber);
      } catch (eBq) {
        Logger.log('Aviso getPurchaseOrderItems en apiRunInvoiceReconciliation: ' + eBq.message);
      }
    }

    // Nunca se sintetiza la factura a partir de la OC: cruzar la OC contra sí misma da un "calce conforme" falso.
    if (!invoiceData || !invoiceData.items || invoiceData.items.length === 0) {
      throw new Error(`No se pudieron obtener los ítems de la factura ${docId}.` + (errorXml ? ` Detalle: ${errorXml}` : ''));
    }

    // 4. Ejecutar el cruce con el motor de diagnóstico
    const resultado = ejecutarCruceSkuPorSku(invoiceData, poData);

    return {
      success: true,
      data: {
        reconciliacion: resultado,
        factura: invoiceData,
        po_info: poData
      }
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Ejecuta la conciliación automática 1 a 1 para datos cargados (OC, Recepciones y Factura).
 * @param {Object} customPayload { factura, orden_compra, recepciones }
 */
function apiReconcileUploadedData(customPayload) {
  try {
    if (!customPayload) throw new Error('Carga de datos vacía.');

    let invoiceData = customPayload.factura;
    let poData = customPayload.orden_compra;
    const recepciones = customPayload.recepciones || [];

    if (!invoiceData || !invoiceData.items || invoiceData.items.length === 0) {
      throw new Error('La factura no contiene ítems para conciliar.');
    }

    // Normalizar estructura básica de la factura si viene de CSV/manual
    if (!invoiceData.folio) invoiceData.folio = 'FAC-' + Date.now().toString().slice(-6);
    if (!invoiceData.emisor) {
      invoiceData.emisor = {
        rut: customPayload.rut || '-',
        razon_social: customPayload.proveedor || 'Proveedor Conciliación'
      };
    }

    // Si no se proporcionó OC estructurada, armarla a partir de recepciones o valores predeterminados
    if (!poData || !poData.items || poData.items.length === 0) {
      poData = {
        po_order_id: customPayload.po_number || 'OC-' + invoiceData.folio,
        warehouse_name: customPayload.warehouse || 'Almacén Central 6202 (Chile)',
        order_status: 'Cargada para Conciliación',
        po_found: true,
        items: []
      };
    }

    // Si se enviaron recepciones independientes (GR), actualizar o anexar a poData.items
    if (recepciones && recepciones.length > 0) {
      recepciones.forEach(rec => {
        const skuRec = (rec.sku || rec.codigo || '').toString().toLowerCase().trim();
        const eanRec = (rec.ean || '').toString().toLowerCase().trim();
        const qtyRec = parseFloat(rec.cantidad || rec.cantidad_recepcionada || 0);

        let matched = false;
        for (let item of poData.items) {
          const itemSku = (item.sku_id || '').toString().toLowerCase().trim();
          const itemSupp = (item.supplier_sku || '').toString().toLowerCase().trim();
          const itemEans = (item.barcodes || []).map(b => b.toString().toLowerCase().trim());

          if (itemSku === skuRec || itemSupp === skuRec || (eanRec && itemEans.includes(eanRec))) {
            item.quantity_delivered = qtyRec;
            item.amt_delivered_lc = qtyRec * (item.cost_unit_lc || 0);
            matched = true;
            break;
          }
        }

        if (!matched && skuRec) {
          poData.items.push({
            sku_id: rec.sku || rec.codigo,
            supplier_sku: rec.supplier_sku || rec.codigo,
            barcodes: rec.ean ? [rec.ean] : [],
            product_name: rec.descripcion || rec.producto || 'Recepción en Bodega',
            quantity_ordered: qtyRec,
            quantity_delivered: qtyRec,
            cost_unit_lc: parseFloat(rec.costo || rec.precio || 0),
            amt_ordered_lc: qtyRec * parseFloat(rec.costo || rec.precio || 0),
            amt_delivered_lc: qtyRec * parseFloat(rec.costo || rec.precio || 0)
          });
        }
      });
    }

    // Ejecutar el cruce detallado con CruceEngine.gs
    const resultado = ejecutarCruceSkuPorSku(invoiceData, poData);

    return {
      success: true,
      data: {
        reconciliacion: resultado,
        factura: invoiceData,
        po_info: poData
      }
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC del botón "Calcular/Recalcular diferencias" (Paso 2): un solo viaje.
 * Si la OC llega sin líneas, las lee aquí (BigQuery, con caché) y luego hace el cruce SKU x SKU.
 * Antes eran dos llamadas seguidas desde el navegador: apiGetPurchaseOrder + apiReconcileUploadedData.
 * @param {Object} customPayload { factura, orden_compra }
 */
function apiCalcularCruceWizard(customPayload) {
  try {
    if (!customPayload) throw new Error('Carga de datos vacía.');
    const oc = customPayload.orden_compra;
    const sinLineas = !oc || !oc.items || oc.items.length === 0;
    if (sinLineas && oc && oc.po_order_id) {
      try {
        const poBq = getPurchaseOrderItems(oc.po_order_id);
        if (poBq && poBq.items && poBq.items.length > 0) {
          // Se conservan los datos que ya traía la OC del navegador (almacén, aforo) y se completan con BigQuery
          customPayload.orden_compra = Object.assign({}, poBq, oc, {
            items: poBq.items,
            po_found: true
          });
        }
      } catch (eBq) {
        Logger.log('Aviso getPurchaseOrderItems en apiCalcularCruceWizard: ' + eBq.message);
      }
    }
    return apiReconcileUploadedData(customPayload);
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC Endpoint Oficial: Genera un Google Spreadsheet nativo en Google Drive con el formato oficial
 * de Cuentas por Pagar / Finanzas D-Marts Chile (idéntico a la plantilla modelo):
 * https://docs.google.com/spreadsheets/d/1tV8no7qLQI_6dVMoqN8dMGJdb0E4rYTE/edit?gid=1066181932#gid=1066181932
 *
 * @param {Object|string} payload - Parámetros de conciliación
 * @return {Object} { success: boolean, spreadsheet_id: string, url: string, name: string, total_items: number, total_diferencias: number, monto_diferencias: number }
 */
function apiCrearPlanillaConciliacionOficialGoogleSheets(payload) {
  try {
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch (e) {
        // mantener como objeto vacío si falla parseo
        payload = {};
      }
    }
    payload = payload || {};
    return crearPlanillaConciliacionOficialGoogleSheets(payload);
  } catch (error) {
    Logger.log('Error en apiCrearPlanillaConciliacionOficialGoogleSheets: ' + error.message);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * ============================================================================
 * MÓDULO DE AUTONOMÍA Y CONFIGURACIÓN CERO CÓDIGO
 * Permite que el usuario configure parámetros y active la sincronización diaria
 * sin tener que editar ningún archivo de código en Google Apps Script.
 * ============================================================================
 */

/**
 * RPC: Obtiene la configuración activa del sistema y el estado de sincronización.
 */
function apiGetSystemSettings() {
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('AXTEROID_TOKEN') || '';
    const maskedToken = token ? `${token.slice(0, 10)}...${token.slice(-8)}` : '';
    const tokenHealth = (typeof getAxteroidTokenHealth === 'function')
      ? getAxteroidTokenHealth(token)
      : { configured: !!token, status: token ? 'OK' : 'MISSING', message: '' };
    
    // Verificar si el trigger diario está activo
    const triggers = ScriptApp.getProjectTriggers();
    const hasTrigger = triggers.some(t => t.getHandlerFunction() === 'ejecutarSincronizacionAutomatica');

    return {
      success: true,
      data: {
        has_token: !!token,
        masked_token: maskedToken,
        token_health: tokenHealth,
        alert_email: props.getProperty('ALERT_EMAIL') || Session.getActiveUser().getEmail() || '',
        threshold_clp: parseInt(props.getProperty('THRESHOLD_ALERT_CLP') || '1000000', 10),
        spreadsheet_id: props.getProperty('CASES_SPREADSHEET_ID') || '1duL91e3BFgAIeUXjhWhZsEcVgha_ZZZ38xbN0W2ibjo',
        aforos_spreadsheet_id: props.getProperty('AFOROS_SPREADSHEET_ID') || SHEETS_CONFIG.AFOROS_SPREADSHEET_ID,
        auto_sync_enabled: hasTrigger,
        last_sync_time: props.getProperty('LAST_SYNC_TIME') || 'Aún no ejecutada',
        last_sync_status: props.getProperty('LAST_SYNC_STATUS') || 'Pendiente',
        last_sync_descalce_total: parseFloat(props.getProperty('LAST_SYNC_DESCALCE') || '0')
      }
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * RPC: Guarda la configuración del sistema en ScriptProperties sin tocar código.
 */
function apiSaveSystemSettings(settings) {
  try {
    const props = PropertiesService.getScriptProperties();
    
    if (settings.token && !settings.token.includes('...')) {
      props.setProperty('AXTEROID_TOKEN', settings.token.trim());
    }
    if (settings.alert_email) {
      props.setProperty('ALERT_EMAIL', settings.alert_email.trim());
    }
    if (settings.threshold_clp !== undefined) {
      props.setProperty('THRESHOLD_ALERT_CLP', settings.threshold_clp.toString());
    }
    if (settings.spreadsheet_id) {
      props.setProperty('CASES_SPREADSHEET_ID', settings.spreadsheet_id.trim());
    }
    if (settings.aforos_spreadsheet_id) {
      props.setProperty('AFOROS_SPREADSHEET_ID', settings.aforos_spreadsheet_id.trim());
    }

    // Gestionar el trigger de fondo diario (07:00 AM)
    if (settings.auto_sync_enabled !== undefined) {
      gestionarTriggerDiario(settings.auto_sync_enabled);
    }

    return {
      success: true,
      message: 'Configuración guardada exitosamente.',
      data: apiGetSystemSettings().data
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * RPC: Registra o actualiza un caso individual en el Google Spreadsheet de la Tribu (Chile 6202 / CL).
 */
function apiPushCaseToSpreadsheet(caseObj) {
  try {
    const res = appendOrUpdateCaseInSpreadsheet(caseObj);
    return { success: true, data: res };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * Activa o desactiva el Trigger programado diario (07:00 AM hora Chile).
 */
function gestionarTriggerDiario(activar) {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'ejecutarSincronizacionAutomatica') {
      ScriptApp.deleteTrigger(t);
    }
  });

  if (activar) {
    ScriptApp.newTrigger('ejecutarSincronizacionAutomatica')
      .timeBased()
      .atHour(7)
      .everyDays(1)
      .inTimezone('America/Santiago')
      .create();
  }
}

/**
 * RPC: Ejecuta la sincronización manual inmediata a demanda.
 */
function apiRunManualSyncNow() {
  try {
    const resultado = ejecutarSincronizacionAutomatica();
    return {
      success: true,
      data: resultado
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * RUTINA EN SEGUNDO PLANO (AUTOMÁTICA):
 * Se ejecuta automáticamente todos los días a las 07:00 AM sin intervención humana.
 * 1. Consulta facturas recientes de proveedores críticos (Nestlé, Carozzi, Andina, Softys).
 * 2. Cruza con BigQuery.
 * 3. Actualiza el snapshot del día.
 * 4. Si el descalce supera el umbral configurado, envía un email proactivo de alerta.
 */
function ejecutarSincronizacionAutomatica() {
  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const startTime = now.toISOString();

  // Proveedores de Lista Blanca Monitoreados
  const WHITELIST_PROVIDERS = [
    { name: 'Nestle Chile SA', rut: '96557910-9', cm: 'Constanza Urra' },
    { name: 'Empresas Carozzi SA', rut: '96591040-9', cm: 'Daniela Reyes' },
    { name: 'Embotelladora Andina SA', rut: '91144000-8', cm: 'Javiera Rogers' },
    { name: 'Softys Chile SpA', rut: '76169670-K', cm: 'Nicolas Lopez' }
  ];

  // Rango de fechas: últimos 15 días móviles
  const dteHasta = now.toISOString().slice(0, 10);
  const dteDesdeObj = new Date(now.getTime() - (15 * 24 * 60 * 60 * 1000));
  const dteDesde = dteDesdeObj.toISOString().slice(0, 10);

  let totalFacturasRevisadas = 0;
  let totalMontoFacturado = 0;
  let totalDescalceDetectado = 0;
  const proveedoresConAlerta = [];

  WHITELIST_PROVIDERS.forEach(prov => {
    try {
      const docsRes = searchAxteroidDocs({
        tax_id: prov.rut,
        date__gte: dteDesde,
        date__lte: dteHasta,
        page_size: 500,
        fetchAll: true
      });

      const docs = docsRes.results || docsRes.documents || [];
      totalFacturasRevisadas += docs.length;

      let descalceProveedor = 0;
      const facturasObservadas = [];

      // Pre-cargar masivamente todas las POs del lote de documentos
      const allPoRefs = docs.map(d => d.order_reference).filter(Boolean);
      const massivePoMap = (typeof getMassivePurchaseOrders === 'function')
        ? getMassivePurchaseOrders(allPoRefs)
        : {};

      docs.forEach(doc => {
        totalMontoFacturado += (doc.amount_total || 0);

        // Si la factura tiene PO o referencia, auditar
        if (doc.order_reference) {
          try {
            const digits = typeof extraerPoBaseDigits === 'function' ? extraerPoBaseDigits(doc.order_reference) : '';
            const poData = massivePoMap[doc.order_reference] ||
              massivePoMap['PO' + digits] ||
              massivePoMap[digits] ||
              getPurchaseOrderItems(doc.order_reference);
            if (poData && poData.po_found) {
              const xmlText = fetchAxteroidXml(doc.id);
              const invoiceData = parseDteXml(xmlText);
              const cruce = ejecutarCruceSkuPorSku(invoiceData, poData);
              if (cruce && cruce.resumen && cruce.resumen.total_monto_a_reclamar > 0) {
                descalceProveedor += cruce.resumen.total_monto_a_reclamar;
                facturasObservadas.push({
                  folio: doc.serial,
                  po: doc.order_reference,
                  reclamar: cruce.resumen.total_monto_a_reclamar,
                  motivo: cruce.resumen.estado_general
                });
              }
            } else {
              // PO no encontrada o sin recepción
              const descalceSinPo = parseMontoClean(doc.amount_net || doc.amount_total);
              descalceProveedor += descalceSinPo;
              facturasObservadas.push({
                folio: doc.serial,
                po: doc.order_reference || 'S/PO',
                reclamar: descalceSinPo,
                motivo: 'OC no encontrada en bodega'
              });
            }
          } catch (e) {
            Logger.log(`Error cruzando doc ${doc.serial}: ${e.message}`);
          }
        }
      });

      totalDescalceDetectado += descalceProveedor;
      if (descalceProveedor > 0) {
        proveedoresConAlerta.push({
          proveedor: prov.name,
          rut: prov.rut,
          cm: prov.cm,
          descalce: descalceProveedor,
          facturas: facturasObservadas
        });
      }
    } catch (errProv) {
      Logger.log(`Error procesando proveedor ${prov.name}: ${errProv.message}`);
    }
  });

  // 3. Sincronizar y alimentar automáticamente el Google Spreadsheet maestro de casos
  let spreadsheetFeedResult = null;
  try {
    spreadsheetFeedResult = syncAndFeedSpreadsheet();
    Logger.log(`Google Spreadsheet alimentado con éxito: ${spreadsheetFeedResult.casos_procesados} casos actualizados.`);
  } catch (errSheet) {
    Logger.log(`Aviso al alimentar Google Spreadsheet: ${errSheet.message}`);
  }

  // Guardar estado del último sync
  props.setProperty('LAST_SYNC_TIME', new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' }));
  props.setProperty('LAST_SYNC_STATUS', 'Completado');
  props.setProperty('LAST_SYNC_DESCALCE', totalDescalceDetectado.toString());

  // Enviar alerta por email si supera el umbral configurado
  const threshold = parseFloat(props.getProperty('THRESHOLD_ALERT_CLP') || '1000000');
  const alertEmail = props.getProperty('ALERT_EMAIL');

  if (alertEmail && totalDescalceDetectado >= threshold && proveedoresConAlerta.length > 0) {
    enviarEmailAlertaProactiva(alertEmail, totalDescalceDetectado, proveedoresConAlerta, dteDesde, dteHasta);
  }

  return {
    timestamp: startTime,
    facturas_revisadas: totalFacturasRevisadas,
    monto_total_facturado: totalMontoFacturado,
    descalce_total: totalDescalceDetectado,
    proveedores_con_descalce: proveedoresConAlerta
  };
}

/**
 * Envía email proactivo con resumen ejecutivo de descalces.
 */
function enviarEmailAlertaProactiva(recipient, totalDescalce, proveedores, desde, hasta) {
  const subject = `🚨 [ALERTA CONCILIACIÓN DMARTS] Descalces detectados por $${Math.round(totalDescalce).toLocaleString('es-CL')} CLP`;

  let bodyHtml = `
    <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 650px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      <div style="background-color: #ff1a53; color: white; padding: 20px;">
        <h2 style="margin: 0;">Alerta Automática de Conciliación Axteroid</h2>
        <p style="margin: 4px 0 0 0; opacity: 0.9;">Sociedad 6202 &bull; CD_36_CD_Chile &bull; Periodo: ${desde} al ${hasta}</p>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 1.1rem; margin-top: 0;">
          El monitor automático ha detectado <strong>$${Math.round(totalDescalce).toLocaleString('es-CL')} CLP</strong> en facturas con diferencias o retención respecto a recepciones de bodega.
        </p>
        <table style="width: 100%; border-collapse: collapse; margin-top: 16px;">
          <thead>
            <tr style="background-color: #f1f5f9; text-align: left; font-size: 0.85rem;">
              <th style="padding: 10px; border-bottom: 2px solid #cbd5e1;">Proveedor</th>
              <th style="padding: 10px; border-bottom: 2px solid #cbd5e1;">Category Manager</th>
              <th style="padding: 10px; border-bottom: 2px solid #cbd5e1; text-align: right;">Descalce a Reclamar</th>
            </tr>
          </thead>
          <tbody>
  `;

  proveedores.forEach(p => {
    bodyHtml += `
      <tr style="border-bottom: 1px solid #e2e8f0; font-size: 0.9rem;">
        <td style="padding: 10px;"><strong>${p.proveedor}</strong><br><span style="color:#64748b; font-size:0.8rem;">${p.rut}</span></td>
        <td style="padding: 10px;">${p.cm}</td>
        <td style="padding: 10px; text-align: right; color: #ef4444; font-weight: bold;">$${Math.round(p.descalce).toLocaleString('es-CL')} CLP</td>
      </tr>
    `;
  });

  bodyHtml += `
          </tbody>
        </table>
        <div style="margin-top: 24px; padding: 16px; background-color: #f8fafc; border-radius: 6px; font-size: 0.85rem; color: #475569;">
          <strong>Acción Sugerida:</strong> Ingresa a la Web App de Conciliación para emitir el detalle de reclamo para Comercial o solicitar las Notas de Crédito correspondientes.
        </div>
      </div>
      <div style="background-color: #f1f5f9; padding: 12px 24px; font-size: 0.75rem; color: #64748b; text-align: center;">
        Generado automáticamente por Axteroid Dmarts Conciliator &bull; No requiere intervención de código.
      </div>
    </div>
  `;

  MailApp.sendEmail({
    to: recipient,
    subject: subject,
    htmlBody: bodyHtml
  });
}

/**
 * RPC: Carga en vivo TODAS las facturas DTE de la Sociedad 6202 desde Axteroid (sin límite de 50)
 * y las cruza automáticamente con las Órdenes de Compra y Recepciones de BigQuery.
 * Soporta sincronización masiva multipágina y paginación progresiva.
 * @param {Object} options Filtros opcionales { limit, page, page_size, workspace, includeCreditNotes }
 */
function apiCargarFacturasAxteroidEnVivo(options) {
  try {
    options = options || {};
    const limit = (options.limit && Number(options.limit) > 0) ? Number(options.limit) : 2500;
    const page = Math.max(1, Number(options.page) || 1);
    const pageSize = Math.min(Number(options.page_size) || Math.min(limit, 1000), 1000);
    const ws = options.workspace || AXTEROID_CONFIG.DEFAULT_WORKSPACE;

    // 1. Obtener facturas en vivo desde la API de Axteroid para Sociedad 6202
    let rawDocs = [];
    let meta = { total_count: 0, page: page, has_more: false, next_page: null };

    if (typeof fetchRecentAxteroidInvoices === 'function') {
      const fetchRes = fetchRecentAxteroidInvoices(limit, ws, {
        page: page,
        page_size: pageSize,
        withMeta: true,
        includeCreditNotes: options.includeCreditNotes !== false
      });
      if (fetchRes && Array.isArray(fetchRes.results)) {
        rawDocs = fetchRes.results;
        meta = fetchRes;
      } else if (Array.isArray(fetchRes)) {
        rawDocs = fetchRes;
      }
    }

    // 1b. En la primera página, fusionar siempre con el catálogo auditado local SAP (sin duplicar folios)
    if (page === 1 && typeof getFacturasLocalesPorPo === 'function') {
      const localDocs = getFacturasLocalesPorPo('ALL') || [];
      if (localDocs.length > 0) {
        const seenSerials = new Set(rawDocs.map(d => String(d.serial || d.number || '').trim()).filter(Boolean));
        localDocs.forEach(ld => {
          const s = String(ld.serial || ld.number || '').trim();
          if (s && !seenSerials.has(s)) {
            seenSerials.add(s);
            rawDocs.push(ld);
          }
        });
      }
    }

    if (!rawDocs || rawDocs.length === 0) {
      return {
        success: true,
        sociedad: '6202',
        sociedad_nombre: 'Delivery Hero Stores Chile SpA (Sociedad 6202)',
        count: 0,
        total_available: 0,
        page: page,
        has_more: false,
        next_page: null,
        invoices: []
      };
    }

    // 2. Extraer números de OC únicos de las facturas y pre-cargar POs conocidas
    const poMap = {};
    const poList = [];

    if (typeof BQ_KNOWN_POS === 'object' && BQ_KNOWN_POS !== null) {
      Object.keys(BQ_KNOWN_POS).forEach(k => {
        const cleanK = String(k).replace(/^PO/i, '').replace(/^OC/i, '').replace(/^0+/, '').trim();
        if (cleanK) poMap[cleanK] = BQ_KNOWN_POS[k];
      });
    }

    rawDocs.forEach(d => {
      const ref = d.order_reference || (typeof extractPoFromReferences === 'function' ? extractPoFromReferences(d.references) : '');
      if (ref) {
        const cleanDigits = (typeof extraerPoBaseDigits === 'function' ? extraerPoBaseDigits(ref) : '') ||
          String(ref).replace(/^PO/i, '').replace(/^OC/i, '').replace(/^0+/, '').trim();
        if (cleanDigits && !poList.includes(cleanDigits)) {
          poList.push(cleanDigits);
        }
      }
    });

    // 3. Consultar BigQuery para enriquecer con datos de recepción y almacén de Sociedad 6202
    if (poList.length > 0 && typeof queryMultiplePurchaseOrdersSummary === 'function') {
      try {
        const bqPos = queryMultiplePurchaseOrdersSummary(poList, { forceRefresh: Boolean(options.forceBqRefresh) });
        if (bqPos && Array.isArray(bqPos)) {
          bqPos.forEach(p => {
            const clean = String(p.po_order_id || '').replace(/^PO/i, '').replace(/^OC/i, '').replace(/^0+/, '').trim();
            if (clean && !poMap[clean]) poMap[clean] = p;
          });
        }
      } catch (eBq) {
        Logger.log('Aviso consultando resumen de POs en BigQuery: ' + eBq.message);
      }
    }

    // 4. Formatear y contrastar cada factura con BigQuery
    const formattedInvoices = rawDocs.map(doc => {
      const rawNet = parseMontoClean(doc.amount_net);
      const rawTot = parseMontoClean(doc.amount_total);
      const neto = rawNet > 0 ? rawNet : (rawTot > 0 ? Math.round(rawTot / 1.19) : 0);
      const total = rawTot > 0 ? rawTot : Math.round(neto * 1.19);

      const docType = String(doc.type || doc.doc_type || 'CL33').toUpperCase();
      const isNc = Boolean(doc.is_nc || doc.es_nc || docType === 'CL61' || docType === '61' || docType === 'NC');

      const poRef = doc.order_reference || (typeof extractPoFromReferences === 'function' ? extractPoFromReferences(doc.references) : '') || '';
      const cleanPoDigits = (typeof extraerPoBaseDigits === 'function' ? extraerPoBaseDigits(poRef) : '') ||
        String(poRef).replace(/^PO/i, '').replace(/^OC/i, '').replace(/^0+/, '').trim();
      const bqPo = poMap[cleanPoDigits] || null;

      const poNumber = bqPo ? (bqPo.po_order_id || ('PO' + cleanPoDigits)) : (cleanPoDigits ? ('PO' + cleanPoDigits) : 'S/OC');
      const almacen = bqPo ? (bqPo.warehouse_name || 'CH_36_CD_Chile (Sociedad 6202)') : 'CH_36_CD_Chile (Sociedad 6202)';
      const recBodega = bqPo && bqPo.total_recepcionado_neto !== undefined ? Number(bqPo.total_recepcionado_neto) : null;
      const aforoTipo = (bqPo && bqPo.condicion_aforo) || doc.aforo_tipo || (isNc ? 'NOTA DE CRÉDITO' : 'SOCIEDAD 6202 DTE');

      let difMl = null;
      let badgeEstado = 'SIN_OC';
      if (recBodega !== null) {
        difMl = (bqPo && bqPo.dif_ml !== undefined && bqPo.dif_ml !== null) ? Number(bqPo.dif_ml) : (neto - recBodega);
        if (difMl > 100) badgeEstado = 'FALTANTE_BODEGA';
        else if (difMl < -100) badgeEstado = 'SOBRELLEGADA';
        else badgeEstado = 'CONFORME';
      }

      return {
        folio: String(doc.serial || doc.number || doc.id),
        tipo_dte: docType,
        es_nc: isNc,
        is_nc: isNc,
        proveedor: doc.supplier_name || (bqPo && bqPo.supplier_name) || 'Proveedor',
        rut: doc.supplier_tax_id || doc.tax_id || (bqPo && bqPo.supplier_tax_id) || '-',
        fecha: (doc.date || doc.issued_date || '').slice(0, 10),
        monto_neto: Number(neto) || 0,
        monto_total: Number(total) || 0,
        impuesto_interno: axImpuestoInterno(doc),
        recepcionado_bodega: recBodega !== null ? recBodega : 0,
        dif_ml: difMl !== null ? difMl : 0,
        estado_calce: badgeEstado,
        oc_asociada: poNumber,
        almacen: almacen,
        aforo_tipo: aforoTipo,
        ax_doc_id: doc.id || ('local_' + doc.serial),
        order_reference: poRef,
        items: doc.items || []
      };
    });

    const bqTelemetry = (typeof getBigQueryConsumptionTelemetry === 'function')
      ? getBigQueryConsumptionTelemetry()
      : null;

    return {
      success: true,
      sociedad: '6202',
      sociedad_nombre: 'Delivery Hero Stores Chile SpA (Sociedad 6202)',
      workspace: ws,
      count: formattedInvoices.length,
      total_available: Math.max(meta.total_count || 0, formattedInvoices.length),
      page: page,
      has_more: Boolean(meta.has_more),
      next_page: meta.next_page || null,
      bq_telemetry: bqTelemetry,
      invoices: formattedInvoices
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * RPC: Obtiene el estado de refresco de las 3 tablas de BigQuery + Data Origins y las métricas de ahorro de consumo.
 * @param {boolean} forceCheck Si es true, fuerza lectura de metadatos INFORMATION_SCHEMA (0 bytes scan)
 */
function apiGetDataRefreshAndConsumptionStatus(forceCheck) {
  try {
    const bqStatus = (typeof getBigQueryTablesFreshnessStatus === 'function')
      ? getBigQueryTablesFreshnessStatus(Boolean(forceCheck))
      : { checked_at: new Date().toISOString(), tables: [], telemetry: {} };
    return {
      success: true,
      axteroid_cadence: 'Tiempo Real (API /rec-docs + SII XML)',
      bigquery: bqStatus
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Purga manualmente la caché inteligente de BigQuery para forzar una lectura en vivo.
 */
function apiPurgeBigQuerySmartCache() {
  try {
    const res = (typeof purgeBigQuerySmartCache === 'function')
      ? purgeBigQuerySmartCache()
      : { success: true };
    const bqStatus = (typeof getBigQueryTablesFreshnessStatus === 'function')
      ? getBigQueryTablesFreshnessStatus(true)
      : null;
    return {
      success: true,
      purge: res,
      bigquery: bqStatus
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
}




/**
 * ============================================================================
 * RPC ENDPOINTS PARA AGENTES AUTÓNOMOS (Agente 1, Agente 2, Orquestador)
 * ============================================================================
 */

/**
 * RPC: Ejecuta manualmente un ciclo completo de los Agentes Autónomos.
 */
function apiRunAutonomousAgentsCycle() {
  try {
    const summary = AgentOrchestrator.runFullCycle();
    return { success: true, summary: summary };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Consulta el estado de las colas de los agentes autónomos.
 */
function apiGetAutonomousAgentsStatus() {
  try {
    const status = AgentOrchestrator.getStatus();
    return { success: true, status: status };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Instala o activa el disparador periódico horario de Apps Script.
 */
function apiInstallAutonomousTriggers() {
  try {
    const res = AgentOrchestrator.installTriggers();
    return { success: true, result: res };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Desinstala o pausa los disparadores periódicos.
 */
function apiUninstallAutonomousTriggers() {
  try {
    const res = AgentOrchestrator.uninstallTriggers();
    return { success: true, result: res };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Consulta y concilia una Orden de Compra específica usando los Agentes Autónomos.
 * @param {string} poInput Número de OC (ej. 526150 o PO526150)
 */
function apiAgentReconcileSpecificPo(poInput) {
  try {
    if (typeof AgentOrchestrator !== 'undefined' && typeof AgentOrchestrator.reconcileSpecificPo === 'function') {
      return AgentOrchestrator.reconcileSpecificPo(poInput);
    }
    return { success: false, error: 'AgentOrchestrator.reconcileSpecificPo no está disponible.' };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * RPC: Consulta el reporte oficial de conciliación SAP 3WM (peya-datamarts-pro.dm_fintech.sap_report_3wm).
 * Permite forzar refresco en vivo ({ forceRefresh: true }) desde el panel de corroboración de Etapa 2.
 * @param {string} poNumber Número de OC
 * @param {Object} [options] { forceRefresh: boolean }
 */
function apiGetSap3wmReport(poNumber, options) {
  try {
    if (!poNumber || !String(poNumber).trim()) {
      return { success: false, error: 'Número de Orden de Compra vacío para corroborar en SAP 3WM.' };
    }
    if (typeof getSap3wmReportByPo === 'function') {
      const data = getSap3wmReportByPo(poNumber, options || {});
      return {
        success: true,
        found: Boolean(data && data.found),
        data: data,
        table: (typeof BQ_CONFIG !== 'undefined' && BQ_CONFIG.TABLE_SAP_REPORT_3WM)
          ? BQ_CONFIG.TABLE_SAP_REPORT_3WM
          : 'peya-datamarts-pro.dm_fintech.sap_report_3wm',
        cached: Boolean(data && data.cached),
        queried_at: new Date().toISOString()
      };
    }
    return { success: false, error: 'getSap3wmReportByPo no está disponible en BigQueryAPI.gs' };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * UN SOLO USO: borra las propiedades que dejó el módulo JEV eliminado.
 * Ejecutar una vez desde el editor de Apps Script y luego borrar esta función.
 * Las UserProperties son por usuario: cada persona que haya guardado la config JEV debe ejecutarla.
 */
function limpiarPropiedadesJevHuerfanas() {
  const scriptProps = PropertiesService.getScriptProperties();
  const userProps = PropertiesService.getUserProperties();
  const borradas = [];
  ['AGENTS_PENDING_JEV_QUEUE', 'AGENTS_GENERATED_JEVS', 'JEV_API_KEY', 'SAP_COMPANY_CODE', 'SAP_COST_CENTER']
    .forEach(function (k) {
      if (scriptProps.getProperty(k) !== null) { scriptProps.deleteProperty(k); borradas.push('script:' + k); }
      if (userProps.getProperty(k) !== null) { userProps.deleteProperty(k); borradas.push('user:' + k); }
    });
  Logger.log('Propiedades JEV borradas: ' + (borradas.length ? borradas.join(', ') : 'ninguna (ya estaban limpias)'));
  return borradas;
}
