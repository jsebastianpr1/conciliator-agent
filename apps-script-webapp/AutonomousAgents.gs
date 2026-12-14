/**
 * AutonomousAgents.gs
 * Sistema de Agentes Autónomos de Software para Axteroid Dmarts Agente Conciliador.
 * Delivery Hero / PedidosYa Chile - Sociedad SAP 6202.
 * 
 * Contiene:
 * - DteIngestionAgent (Agente 1): Ingesta periódica, extracción de XML y detección de OC.
 * - ReconciliationAgent (Agente 2): Motor de Agente Conciliador autónomo en BigQuery con reglas de tolerancia.
 * - AgentOrchestrator: Planificador central, gestión de colas de estado y triggers horarios de Apps Script.
 */

const AGENTS_CONFIG = {
  // Configuración del Agente 1 (Ingesta DTE)
  INGESTION: {
    BATCH_SIZE: 500,
    WORKSPACE: 'acc_yZvUK1Aw6y5TAVLD3Y' // Sociedad 6202
  },
  // Configuración del Agente 2 (Reconciliación)
  RECONCILIATION: {
    AMOUNT_TOLERANCE_CLP: 1.0, // Tolerancia de redondeo en pesos chilenos
    // Ciclos (1 por hora) que se reintenta una factura cuya OC aún no tiene recepción, que falló o cuyo XML aún no está disponible
    MAX_RETRIES: 6
  },
  // Almacenamiento de estado de auditoría
  STATE_KEYS: {
    PROCESSED_INVOICES: 'AGENTS_PROCESSED_INVOICES',
    PENDING_RECONCILIATION: 'AGENTS_PENDING_QUEUE',
    LAST_RUN: 'AGENTS_LAST_RUN'
  },
  // Límites de almacenamiento: Script Properties admite ~9 KB por valor y ~500 KB en total
  STORAGE: {
    CHUNK_CHARS: 8000,
    MAX_PROCESSED_ENTRIES: 1000,
    MAX_QUEUE_CHARS: 250000,
    MAX_LAST_RUN_CHARS: 8000,
    LAST_RUN_TOP_N: 25
  },
  // Guardrails de ejecución Apps Script (límite duro 6 min = 360 s)
  EXECUTION: {
    MAX_CYCLE_MS: 270000, // 4.5 min máximo seguro con margen para checkpoint en Script Properties
    LOCK_WAIT_MS: 10000   // Espera máxima para adquirir LockService antes de omitir trigger solapado
  }
};

// ============================================================================
// AgentStore: persistencia JSON troceada en Script Properties
// Un valor de Script Properties no puede superar ~9 KB. Aquí el JSON se reparte en
// trozos (prefijo_0, prefijo_1, ... y prefijo_N con la cantidad) y se reensambla al leer.
// ============================================================================

const AgentStore = {
  /** Escribe `obj` como JSON troceado. Lanza error si no se pudo persistir. */
  writeJson(prefix, obj) {
    const props = PropertiesService.getScriptProperties();
    const json = JSON.stringify(obj);
    const size = AGENTS_CONFIG.STORAGE.CHUNK_CHARS;
    const toSet = {};
    let n = 0;
    for (let i = 0; i < json.length; i += size) {
      toSet[prefix + '_' + n] = json.slice(i, i + size);
      n++;
    }
    const oldN = Number(props.getProperty(prefix + '_N') || 0);
    toSet[prefix + '_N'] = String(n);
    props.setProperties(toSet);
    for (let k = n; k < oldN; k++) props.deleteProperty(prefix + '_' + k);
    props.deleteProperty(prefix); // formato anterior (un solo valor)
  },

  /** Lee JSON troceado; si no existe cae al formato anterior (un solo valor). Devuelve `fallback` si no hay datos. */
  readJson(prefix, fallback) {
    try {
      const props = PropertiesService.getScriptProperties();
      const n = Number(props.getProperty(prefix + '_N') || 0);
      if (n > 0) {
        let json = '';
        for (let i = 0; i < n; i++) json += props.getProperty(prefix + '_' + i) || '';
        return JSON.parse(json);
      }
      const legacy = props.getProperty(prefix);
      return legacy ? JSON.parse(legacy) : fallback;
    } catch (e) {
      return fallback;
    }
  }
};

// ============================================================================
// 🤖 AGENTE 1: DteIngestionAgent (Ingesta y Ciclo de Vida DTE)
// ============================================================================

const DteIngestionAgent = {
  
  /**
   * Ejecuta el ciclo autónomo de ingesta de nuevos DTEs desde Axteroid.
   * @param {Object} options Opciones de ejecución { limit, workspace, forceAll }
   * @returns {Object} Resumen del ciclo de ingesta
   */
  run(options = {}) {
    const startTime = new Date().getTime();
    Logger.log('🚀 [DteIngestionAgent] Iniciando ciclo de ingesta de DTEs...');

    const limit = options.limit || AGENTS_CONFIG.INGESTION.BATCH_SIZE;
    const workspace = options.workspace || AGENTS_CONFIG.INGESTION.WORKSPACE;
    const deadlineMs = Number(options.deadlineMs) || 0;
    const processedMap = this._getProcessedMap();

    // 1. Obtener documentos recientes desde la API de Axteroid
    let recentDocs = [];
    try {
      recentDocs = fetchRecentAxteroidInvoices(limit, workspace) || [];
      Logger.log(`📥 [DteIngestionAgent] Se recuperaron ${recentDocs.length} documentos de Axteroid.`);
    } catch (e) {
      Logger.log(`❌ [DteIngestionAgent] Error consultando Axteroid: ${e.message}`);
      return { success: false, error: e.message, ingested: 0 };
    }

    let newlyIngested = 0;
    let skippedAlreadyProcessed = 0;
    let missingPoCount = 0;
    let timedOutGracefully = false;
    let deferredCount = 0;
    const pendingMarks = []; // { docKey, enrichedDoc }: se marcan como procesados solo si quedan persistidos en la cola

    // 2. Procesar cada DTE para extraer XML, items y número de Orden de Compra
    for (let idx = 0; idx < recentDocs.length; idx++) {
      if (deadlineMs > 0 && Date.now() >= deadlineMs) {
        timedOutGracefully = true;
        deferredCount = recentDocs.length - idx;
        Logger.log(`⏱️ [DteIngestionAgent] Presupuesto de tiempo alcanzado; se difieren ${deferredCount} DTEs al próximo ciclo.`);
        break;
      }
      const doc = recentDocs[idx];
      // El folio se repite entre proveedores: la clave incluye el RUT emisor cuando se conoce
      const legacyKey = `${doc.type || 'CL33'}_${doc.serial || doc.id}`;
      const docKey = doc.supplier_tax_id ? `${doc.type || 'CL33'}_${doc.supplier_tax_id}_${doc.serial || doc.id}` : legacyKey;

      // Si ya fue procesado (también con la clave anterior, sin RUT) y no se fuerza relectura, saltar
      if (!options.forceAll && (processedMap[docKey] || processedMap[legacyKey])) {
        skippedAlreadyProcessed++;
        continue;
      }

      try {
        const enrichedDoc = this.ingestSingleDoc(doc, workspace);

        if (enrichedDoc.hasPo) {
          pendingMarks.push({ docKey: docKey, enrichedDoc: enrichedDoc });
        } else {
          missingPoCount++;
          processedMap[docKey] = { status: 'NO_PO_REFERENCE' };
          Logger.log(`⚠️ [DteIngestionAgent] Folio ${doc.serial} no tiene referencia a Orden de Compra.`);
        }
      } catch (docErr) {
        Logger.log(`⚠️ [DteIngestionAgent] Error procesando documento ${doc.serial || doc.id}: ${docErr.message}`);
      }
    }

    // 3. Encolar para el Agente 2 y marcar como procesados solo los que quedaron realmente persistidos.
    // Los que no caben (o si falla el guardado) quedan sin marcar y se reintentan en el siguiente ciclo.
    const accepted = this._appendPendingQueue(pendingMarks.map(m => m.enrichedDoc));
    const queuedForReconciliation = [];
    let queueOverflow = 0;
    pendingMarks.forEach(m => {
      if (accepted.has(this._queueKey(m.enrichedDoc))) {
        queuedForReconciliation.push(m.enrichedDoc);
        newlyIngested++;
        processedMap[m.docKey] = { status: 'QUEUED_FOR_MATCHING', po: m.enrichedDoc.poNumber };
      } else {
        queueOverflow++;
      }
    });
    if (queueOverflow > 0) {
      Logger.log(`[DteIngestionAgent] ${queueOverflow} DTE no cupieron en la cola de conciliación; se reintentarán en el próximo ciclo.`);
    }
    this._saveProcessedMap(processedMap);

    const duration = ((new Date().getTime() - startTime) / 1000).toFixed(2);
    const summary = {
      success: true,
      duration_seconds: duration,
      retrieved_from_api: recentDocs.length,
      newly_ingested: newlyIngested,
      queued_for_matching: queuedForReconciliation.length,
      skipped_already_processed: skippedAlreadyProcessed,
      missing_po_reference: missingPoCount,
      queue_overflow: queueOverflow,
      timed_out_gracefully: timedOutGracefully,
      deferred_count: deferredCount
    };

    Logger.log(`✅ [DteIngestionAgent] Ciclo completado en ${duration}s: ${JSON.stringify(summary)}`);
    return summary;
  },

  /**
   * Ingesta y enriquece un único documento DTE (extrae XML e ítems).
   * @param {Object} doc Objeto resumen de Axteroid
   * @param {string} workspace Tenant de Axteroid
   */
  ingestSingleDoc(doc, workspace) {
    const docId = doc.id;
    let xmlText = null;
    let parsedXml = null;

    // Intentar obtener y parsear el XML oficial del SII
    try {
      xmlText = fetchAxteroidXml(docId, workspace);
      if (xmlText && typeof parseDteXml === 'function') {
        parsedXml = parseDteXml(xmlText);
      }
    } catch (eXml) {
      Logger.log(`[DteIngestionAgent] Aviso obteniendo XML para doc ${docId}: ${eXml.message}`);
    }

    // Identificar la Orden de Compra
    let poNumber = doc.order_reference || null;
    if (!poNumber && parsedXml && parsedXml.referencias) {
      const refPo = parsedXml.referencias.find(r => r.is_po || r.tipo === '801');
      if (refPo) poNumber = refPo.folio;
    }

    const items = (parsedXml && parsedXml.items && parsedXml.items.length > 0)
      ? parsedXml.items
      : [];

    return {
      docId: docId,
      serial: doc.serial,
      type: doc.type || 'CL33',
      supplier_tax_id: doc.supplier_tax_id || (parsedXml && parsedXml.emisor ? parsedXml.emisor.rut : null),
      supplier_name: doc.supplier_name || (parsedXml && parsedXml.emisor ? parsedXml.emisor.razon_social : null),
      amount_net: doc.amount_net || (parsedXml && parsedXml.totales ? parsedXml.totales.neto : 0),
      amount_total: doc.amount_total || (parsedXml && parsedXml.totales ? parsedXml.totales.total : 0),
      // IVA e impuesto interno (ILA) reales del DTE: sin ellos se estimaría el IVA en 19% del neto y el ILA en 0
      iva: (parsedXml && parsedXml.totales) ? (Number(parsedXml.totales.iva) || 0) : (parseMontoClean(doc.amount_tax) || 0),
      impuesto_interno: (parsedXml && parsedXml.totales && parsedXml.totales.impuesto_interno !== undefined)
        ? (Number(parsedXml.totales.impuesto_interno) || 0)
        : (typeof axImpuestoInterno === 'function' ? axImpuestoInterno(doc) : 0),
      date: doc.date || (parsedXml ? parsedXml.fecha_emision : null),
      poNumber: poNumber,
      hasPo: !!poNumber,
      parsedItems: items,
      rawXmlAvailable: !!xmlText
    };
  },

  // Helpers de persistencia (AgentStore: JSON troceado en ScriptProperties)

  // Mapa persistido de forma compacta: { docKey: 'Q|PO123' | 'N' } (Q = encolado para cruce, N = sin referencia a OC)
  _getProcessedMap() {
    const raw = AgentStore.readJson(AGENTS_CONFIG.STATE_KEYS.PROCESSED_INVOICES, {});
    const map = {};
    Object.keys(raw || {}).forEach(k => {
      const v = raw[k];
      if (v && typeof v === 'object') { map[k] = v; return; } // formato anterior
      const parts = String(v).split('|');
      map[k] = parts[0] === 'N'
        ? { status: 'NO_PO_REFERENCE' }
        : { status: 'QUEUED_FOR_MATCHING', po: parts[1] || null };
    });
    return map;
  },

  _saveProcessedMap(map) {
    try {
      const compact = {};
      Object.keys(map).slice(-AGENTS_CONFIG.STORAGE.MAX_PROCESSED_ENTRIES).forEach(k => {
        const v = map[k] || {};
        compact[k] = v.status === 'NO_PO_REFERENCE' ? 'N' : ('Q|' + (v.po || ''));
      });
      AgentStore.writeJson(AGENTS_CONFIG.STATE_KEYS.PROCESSED_INVOICES, compact);
    } catch (e) {
      Logger.log('[DteIngestionAgent] Error guardando estado de procesados: ' + e.message);
    }
  },

  /**
   * Agrega DTEs a la cola del Agente 2 (sin duplicar por folio).
   * @returns {Set<string>} folios que quedaron persistidos en la cola (incluye los que ya estaban)
   */
  // Identidad de un DTE en la cola: RUT emisor + folio (dos proveedores pueden emitir el mismo folio)
  _queueKey(d) {
    return (d.supplier_tax_id ? d.supplier_tax_id + '|' : '') + d.serial;
  },

  _appendPendingQueue(items) {
    const accepted = new Set();
    if (!items || items.length === 0) return accepted;
    try {
      const queue = ReconciliationAgent._getPendingQueue();
      const maxChars = AGENTS_CONFIG.STORAGE.MAX_QUEUE_CHARS;
      let used = JSON.stringify(queue).length;
      const have = new Set(queue.map(q => this._queueKey(q)));
      items.forEach(newItem => {
        const key = this._queueKey(newItem);
        if (have.has(key)) { accepted.add(key); return; }
        const size = JSON.stringify(newItem).length + 1;
        if (used + size > maxChars) return; // no cabe: no se acepta
        queue.push(newItem);
        have.add(key);
        used += size;
        accepted.add(key);
      });
      AgentStore.writeJson(AGENTS_CONFIG.STATE_KEYS.PENDING_RECONCILIATION, queue);
      return accepted;
    } catch (e) {
      Logger.log('[DteIngestionAgent] Error actualizando cola de conciliación: ' + e.message);
      return new Set(); // nada quedó persistido: ningún DTE se marca como procesado
    }
  }
};

// ============================================================================
// 🤖 AGENTE 2: ReconciliationAgent (Motor Autónomo de Agente Conciliador)
// ============================================================================

const ReconciliationAgent = {

  /**
   * Ejecuta el ciclo autónomo del Agente Conciliador.
   * Procesa la cola de facturas pendientes, consulta BigQuery y ejecuta CruceEngine.
   * @param {Object} options { maxBatchSize }
   * @returns {Object} Resumen de resultados de conciliación
   */
  run(options = {}) {
    const startTime = new Date().getTime();
    Logger.log('⚡ [ReconciliationAgent] Iniciando ciclo del Agente Conciliador...');

    const queue = this._getPendingQueue();
    const maxBatch = options.maxBatchSize || Math.max(queue.length, 250);
    const deadlineMs = Number(options.deadlineMs) || 0;

    if (queue.length === 0) {
      Logger.log('ℹ️ [ReconciliationAgent] No hay facturas pendientes en cola.');
      return { success: true, processed: 0, message: 'Cola vacía.' };
    }

    const batch = queue.splice(0, maxBatch);
    const results = [];
    let perfectMatches = 0;
    let discrepanciesCount = 0;
    let poErrorsCount = 0;
    let incompleteCount = 0;
    let timedOutGracefully = false;
    let deferredItems = [];
    const retry = []; // facturas que se devuelven a la cola para el próximo ciclo
    const maxRetries = AGENTS_CONFIG.RECONCILIATION.MAX_RETRIES;

    // Una factura sin recepción de la OC, sin detalle del XML o con error no se da por resuelta ni se descarta:
    // se reintenta en los siguientes ciclos hasta agotar los intentos.
    const evaluarReintento = (pendingDoc, result) => {
      const reintentable = result.status === 'PO_NOT_FOUND' || result.status === 'NO_INVOICE_LINES' || result.status === 'ERROR';
      if (!reintentable) return false;
      pendingDoc._intentos = (Number(pendingDoc._intentos) || 0) + 1;
      if (pendingDoc._intentos < maxRetries) {
        retry.push(pendingDoc);
        result.will_retry = true;
        result.intentos = pendingDoc._intentos;
        return true;
      }
      result.intentos = pendingDoc._intentos;
      result.retries_exhausted = true;
      return false;
    };

    // PRE-CARGA MASIVA: Consulta unificada de todas las POs del lote en BigQuery
    const allPoNumbers = batch.map(d => d.poNumber).filter(Boolean);
    const massivePoMap = (typeof getMassivePurchaseOrders === 'function')
      ? getMassivePurchaseOrders(allPoNumbers)
      : {};

    for (let i = 0; i < batch.length; i++) {
      if (deadlineMs > 0 && Date.now() >= deadlineMs) {
        timedOutGracefully = true;
        deferredItems = batch.slice(i);
        Logger.log(`⏱️ [ReconciliationAgent] Presupuesto de tiempo alcanzado; checkpoint devolviendo ${deferredItems.length} DTEs a la cola.`);
        break;
      }
      const pendingDoc = batch[i];
      try {
        const poDataPreloaded = massivePoMap[pendingDoc.poNumber] ||
          (typeof extraerPoBaseDigits === 'function' ? massivePoMap[extraerPoBaseDigits(pendingDoc.poNumber)] : null) ||
          null;
        const reconResult = this.reconcileInvoice(pendingDoc, poDataPreloaded);
        results.push(reconResult);
        const seReintenta = evaluarReintento(pendingDoc, reconResult);

        if (reconResult.status === 'MATCHED_PERFECT') {
          perfectMatches++;
        } else if (reconResult.status === 'PO_NOT_FOUND') {
          if (!seReintenta) poErrorsCount++;
        } else if (reconResult.status === 'NO_INVOICE_LINES') {
          if (!seReintenta) incompleteCount++;
        } else {
          discrepanciesCount++;
        }
      } catch (err) {
        Logger.log(`❌ [ReconciliationAgent] Error en folio ${pendingDoc.serial}: ${err.message}`);
        const errResult = {
          serial: pendingDoc.serial,
          poNumber: pendingDoc.poNumber || null,
          supplier_name: pendingDoc.supplier_name || '',
          status: 'ERROR',
          error: err.message
        };
        evaluarReintento(pendingDoc, errResult);
        results.push(errResult);
      }
    }

    // Guardar el remanente no procesado (checkpoint) + cola pendiente + facturas que se reintentarán
    const retrying = retry.length;
    const processedCount = batch.length - deferredItems.length;
    const nextQueue = deferredItems.concat(queue, retry);
    this._savePendingQueue(nextQueue);

    const duration = ((new Date().getTime() - startTime) / 1000).toFixed(2);
    const summary = {
      success: true,
      duration_seconds: duration,
      processed: processedCount,
      perfect_matches: perfectMatches,
      discrepancies: discrepanciesCount,
      po_errors: poErrorsCount,
      incomplete: incompleteCount,
      retrying: retrying,
      deferred_count: deferredItems.length,
      timed_out_gracefully: timedOutGracefully,
      remaining_in_queue: nextQueue.length,
      results: results
    };

    Logger.log(`✅ [ReconciliationAgent] Ciclo completado en ${duration}s: ${JSON.stringify(summary)}`);
    return summary;
  },

  /**
   * Reconcilia exhaustivamente un DTE contra BigQuery usando CruceEngine.gs.
   * @param {Object} pendingDoc Objeto DTE encolado
   * @param {Object} [preloadedPoData] Datos de la PO precargados de la consulta masiva
   * @returns {Object} Diagnóstico y evaluación del Agente Conciliador
   */
  reconcileInvoice(pendingDoc, preloadedPoData) {
    const poNumber = pendingDoc.poNumber;
    if (!poNumber) {
      return {
        serial: pendingDoc.serial,
        poNumber: null,
        status: 'NO_PO_NUMBER',
        verdict: 'Documento sin Orden de Compra asociada.'
      };
    }

    // 1. Obtener ítems y recepciones desde BigQuery (priorizando la consulta masiva)
    let poData = preloadedPoData;
    if (!poData) {
      try {
        poData = getPurchaseOrderItems(poNumber);
      } catch (eBq) {
        Logger.log(`[ReconciliationAgent] Fallo consultando BQ para ${poNumber}: ${eBq.message}`);
      }
    }

    if (!poData || !poData.po_found) {
      return {
        serial: pendingDoc.serial,
        poNumber: poNumber,
        status: 'PO_NOT_FOUND',
        verdict: `La OC ${poNumber} no existe o no tiene recepciones en el almacén de destino.`,
        monto_a_reclamar: pendingDoc.amount_net || 0
      };
    }

    // 2. Preparar invoiceData para CruceEngine
    let invoiceData = {
      folio: String(pendingDoc.serial),
      tipo_dte: pendingDoc.type || '33',
      fecha_emision: pendingDoc.date,
      emisor: {
        rut: pendingDoc.supplier_tax_id || poData.supplier_tax_id || '-',
        razon_social: pendingDoc.supplier_name || poData.supplier_name || 'Proveedor'
      },
      totales: {
        neto: pendingDoc.amount_net,
        total: pendingDoc.amount_total,
        iva: pendingDoc.iva,
        impuesto_interno: pendingDoc.impuesto_interno
      },
      referencias: [{ tipo: '801', folio: poNumber, is_po: true }],
      items: pendingDoc.parsedItems || []
    };

    // Sin líneas en el XML no se puede cruzar SKU x SKU. Antes se proyectaban desde la OC, con lo que la
    // factura "coincidía" con la OC por construcción y se ocultaban las diferencias reales.
    // Primero se reintenta leer el XML; si sigue sin líneas, se informa y no se concilia.
    if (!invoiceData.items || invoiceData.items.length === 0) {
      if (pendingDoc.docId && typeof fetchAxteroidXml === 'function') {
        try {
          const reintento = DteIngestionAgent.ingestSingleDoc({ id: pendingDoc.docId }, AGENTS_CONFIG.INGESTION.WORKSPACE);
          if (reintento && reintento.parsedItems && reintento.parsedItems.length > 0) {
            invoiceData.items = reintento.parsedItems;
            pendingDoc.parsedItems = reintento.parsedItems;
          }
        } catch (eRe) {
          Logger.log(`[ReconciliationAgent] No se pudo releer el XML de ${pendingDoc.serial}: ${eRe.message}`);
        }
      }
      if (!invoiceData.items || invoiceData.items.length === 0) {
        return {
          serial: pendingDoc.serial,
          poNumber: poNumber,
          supplier_name: invoiceData.emisor.razon_social,
          supplier_rut: invoiceData.emisor.rut,
          status: 'NO_INVOICE_LINES',
          verdict: 'No se pudo leer el detalle (XML) de la factura: no se concilia para no comparar la OC contra sí misma.',
          monto_a_reclamar: 0
        };
      }
    }

    // 3. Ejecutar cruce con CruceEngine.gs
    const cruce = ejecutarCruceSkuPorSku(invoiceData, poData);
    const resumen = cruce.resumen || {};
    const montoReclamar = Number(resumen.total_monto_a_reclamar || resumen.total_monto_reclamar || 0);
    const faltanteFisico = Number(resumen.total_faltante_recepcion || 0);
    const descalcePrecio = Number(resumen.total_descalce_precio || 0);
    const noEnOc = Number(resumen.total_no_en_oc || 0);

    // 4. Determinar veredicto según umbrales de tolerancia
    let status = 'MATCHED_PERFECT';
    let verdict = 'Recepción y precios 100% conformes.';

    if (montoReclamar <= AGENTS_CONFIG.RECONCILIATION.AMOUNT_TOLERANCE_CLP) {
      status = 'MATCHED_PERFECT';
      verdict = 'Conforme (dentro de tolerancia de redondeo de $1 CLP).';
    } else {
      if (faltanteFisico > 0 && descalcePrecio > 0) {
        status = 'DISCREPANCY_MIXED';
        verdict = `Discrepancia mixta: Faltante físico ($${faltanteFisico.toLocaleString('es-CL')}) y Desvío de precio ($${descalcePrecio.toLocaleString('es-CL')}).`;
      } else if (faltanteFisico > 0) {
        status = 'DISCREPANCY_SHORTAGE';
        verdict = `Faltante físico en bodega por $${faltanteFisico.toLocaleString('es-CL')} (Requiere NC).`;
      } else if (descalcePrecio > 0) {
        status = 'DISCREPANCY_PRICE';
        verdict = `Sobreprecio respecto a la OC por $${descalcePrecio.toLocaleString('es-CL')} (PPV).`;
      } else if (noEnOc > 0) {
        status = 'DISCREPANCY_UNORDERED';
        verdict = `Ítems facturados no presentes en la OC por $${noEnOc.toLocaleString('es-CL')}.`;
      } else {
        status = 'DISCREPANCY_GENERAL';
        verdict = `Diferencia de liquidación neta por $${montoReclamar.toLocaleString('es-CL')}.`;
      }
    }

    return {
      serial: pendingDoc.serial,
      poNumber: poNumber,
      supplier_name: invoiceData.emisor.razon_social,
      supplier_rut: invoiceData.emisor.rut,
      status: status,
      verdict: verdict,
      total_facturado_neto: resumen.total_facturado_neto || pendingDoc.amount_net,
      total_recepcionado_neto: resumen.total_recepcionado_neto || 0,
      monto_a_reclamar: montoReclamar,
      desglose: {
        faltante_fisico: faltanteFisico,
        descalce_precio: descalcePrecio,
        no_en_oc: noEnOc
      },
      resumen: {
        total_facturado_neto: resumen.total_facturado_neto || pendingDoc.amount_net,
        total_recepcionado_neto: resumen.total_recepcionado_neto || 0,
        total_monto_a_reclamar: montoReclamar,
        total_faltante_recepcion: faltanteFisico,
        total_descalce_precio: descalcePrecio,
        total_no_en_oc: noEnOc,
        // Campos que necesita la cuadratura oficial (IVA real, ILA y tipo de DTE)
        tipo_dte: resumen.tipo_dte || pendingDoc.type || null,
        iva_factura: resumen.iva_factura || 0,
        impuesto_interno_factura: resumen.impuesto_interno_factura || 0,
        total_facturado_comparable: resumen.total_facturado_comparable,
        dif_ml: resumen.dif_ml,
        folio_factura: pendingDoc.serial,
        po_referencia: poNumber,
        proveedor_nombre: invoiceData.emisor.razon_social,
        proveedor_rut: invoiceData.emisor.rut,
        fecha_emision: pendingDoc.date
      },
      lineas: cruce.lineas || [],
      lineas_auditadas: (cruce.lineas || []).length
    };
  },

  // Helpers de cola pendiente (AgentStore: JSON troceado en ScriptProperties)
  _getPendingQueue() {
    const q = AgentStore.readJson(AGENTS_CONFIG.STATE_KEYS.PENDING_RECONCILIATION, []);
    return Array.isArray(q) ? q : [];
  },

  _savePendingQueue(queue) {
    try {
      AgentStore.writeJson(AGENTS_CONFIG.STATE_KEYS.PENDING_RECONCILIATION, queue);
    } catch (e) {
      Logger.log('[ReconciliationAgent] Error guardando cola: ' + e.message);
    }
  }
};

// ============================================================================
// 🎮 ORQUESTADOR Y CONTROLADORES DE DISPARO (Triggers)
// ============================================================================

const AgentOrchestrator = {

  /**
   * Ejecuta el ciclo completo integrado con protección LockService y guardrail de tiempo:
   * Agente 1 (Ingesta) -> Agente 2 (Matching).
   * @param {Object} [options] Opciones { maxCycleMs, lockWaitMs }
   */
  runFullCycle(options = {}) {
    let lock = null;
    let lockAcquired = false;
    const lockWaitMs = (options && options.lockWaitMs !== undefined)
      ? Number(options.lockWaitMs)
      : AGENTS_CONFIG.EXECUTION.LOCK_WAIT_MS;

    if (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function') {
      lock = LockService.getScriptLock();
      lockAcquired = lock.tryLock(Math.max(0, lockWaitMs));
      if (!lockAcquired) {
        Logger.log('🔒 [AgentOrchestrator] LockService ocupado: otro ciclo autónomo ya está en ejecución.');
        return {
          success: false,
          skipped: true,
          reason: 'LOCK_BUSY',
          message: 'Otro ciclo autónomo ya está en ejecución; se omite para evitar solapamiento.'
        };
      }
    }

    try {
      Logger.log('🏁 [AgentOrchestrator] Iniciando ciclo de automatización integral (Agentes 1 y 2)...');
      const maxCycleMs = Number(options && options.maxCycleMs) || AGENTS_CONFIG.EXECUTION.MAX_CYCLE_MS;
      const deadlineMs = Date.now() + maxCycleMs;

      // Paso 1: Ingestar DTEs nuevos respetando el presupuesto de tiempo compartido
      const ingestionSummary = DteIngestionAgent.run({
        limit: AGENTS_CONFIG.INGESTION.BATCH_SIZE,
        deadlineMs: deadlineMs
      });

      // Paso 2: Ejecutar conciliación sobre la cola pendiente si queda margen seguro
      let reconciliationSummary;
      if (Date.now() < deadlineMs) {
        reconciliationSummary = ReconciliationAgent.run({
          maxBatchSize: 250,
          deadlineMs: deadlineMs
        });
      } else {
        const pendingCount = ReconciliationAgent._getPendingQueue().length;
        Logger.log(`⏱️ [AgentOrchestrator] Sin tiempo restante para Agente 2; ${pendingCount} DTEs quedan en cola para el próximo trigger.`);
        reconciliationSummary = {
          success: true,
          processed: 0,
          timed_out_gracefully: true,
          deferred_count: pendingCount,
          remaining_in_queue: pendingCount,
          results: [],
          message: 'Omitido en este ciclo por presupuesto de tiempo; continúa en el próximo trigger.'
        };
      }

      const totalSummary = {
        timestamp: new Date().toISOString(),
        timed_out_gracefully: !!(ingestionSummary.timed_out_gracefully || reconciliationSummary.timed_out_gracefully),
        ingestion: ingestionSummary,
        reconciliation: reconciliationSummary
      };

      this._saveLastRun(totalSummary);

      Logger.log('🏁 [AgentOrchestrator] Ciclo integral finalizado: ' + JSON.stringify(totalSummary));
      return totalSummary;
    } finally {
      if (lockAcquired && lock && typeof lock.releaseLock === 'function') {
        try { lock.releaseLock(); } catch (eRel) {}
      }
    }
  },

  /**
   * Guarda un resumen compacto del último ciclo (conteos + facturas con diferencias) para el tablero.
   * Sin esto, el resultado del ciclo horario se descarta al terminar el trigger.
   */
  _saveLastRun(total) {
    try {
      const ing = total.ingestion || {};
      const rec = total.reconciliation || {};
      const results = Array.isArray(rec.results) ? rec.results : [];
      const flagged = results
        .filter(r => r && r.status !== 'MATCHED_PERFECT' && !r.will_retry) // lo que se reintenta aún no es concluyente
        .map(r => ({
          serial: r.serial,
          po: r.poNumber || null,
          supplier: (r.supplier_name || '').slice(0, 40),
          status: r.status,
          monto: Math.round(Number(r.monto_a_reclamar) || 0)
        }))
        .sort((a, b) => b.monto - a.monto);

      const lastRun = {
        timestamp: total.timestamp,
        ingestion: {
          retrieved: ing.retrieved_from_api || 0,
          newly_ingested: ing.newly_ingested || 0,
          skipped: ing.skipped_already_processed || 0,
          missing_po: ing.missing_po_reference || 0,
          queue_overflow: ing.queue_overflow || 0,
          error: ing.success === false ? (ing.error || 'Error de ingesta') : null
        },
        reconciliation: {
          processed: rec.processed || 0,
          perfect_matches: rec.perfect_matches || 0,
          discrepancies: rec.discrepancies || 0,
          po_errors: rec.po_errors || 0,
          incomplete: rec.incomplete || 0,
          retrying: rec.retrying || 0,
          deferred: rec.deferred_count || 0,
          timed_out_gracefully: !!(ing.timed_out_gracefully || rec.timed_out_gracefully),
          remaining_in_queue: rec.remaining_in_queue || 0
        },
        flagged_total: flagged.length,
        flagged_monto_total: flagged.reduce((acc, f) => acc + f.monto, 0),
        flagged: flagged.slice(0, AGENTS_CONFIG.STORAGE.LAST_RUN_TOP_N)
      };

      // El valor debe caber en una sola propiedad: se recorta la lista hasta que entre
      const max = AGENTS_CONFIG.STORAGE.MAX_LAST_RUN_CHARS;
      while (lastRun.flagged.length > 0 && JSON.stringify(lastRun).length > max) lastRun.flagged.pop();
      PropertiesService.getScriptProperties().setProperty(AGENTS_CONFIG.STATE_KEYS.LAST_RUN, JSON.stringify(lastRun));
    } catch (e) {
      Logger.log('[AgentOrchestrator] Error guardando resumen del último ciclo: ' + e.message);
    }
  },

  _getLastRun() {
    try {
      const raw = PropertiesService.getScriptProperties().getProperty(AGENTS_CONFIG.STATE_KEYS.LAST_RUN);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },

  /**
   * Instala los disparadores de tiempo periódicos en Google Apps Script.
   * Ejecuta la sincronización y la conciliación cada 1 hora automáticamente.
   */
  installTriggers() {
    this.uninstallTriggers(); // Limpiar previos para evitar duplicidad

    ScriptApp.newTrigger('triggerEjecutarAgentesAutonomos')
      .timeBased()
      .everyHours(1)
      .create();

    Logger.log('⏰ [AgentOrchestrator] Disparador horario instalado exitosamente.');
    return { success: true, message: 'Disparador horario activo (cada 1 hora).' };
  },

  /**
   * Elimina los disparadores activos de los agentes.
   */
  uninstallTriggers() {
    const triggers = ScriptApp.getProjectTriggers();
    let removed = 0;
    for (const t of triggers) {
      if (t.getHandlerFunction() === 'triggerEjecutarAgentesAutonomos') {
        ScriptApp.deleteTrigger(t);
        removed++;
      }
    }
    Logger.log(`🧹 [AgentOrchestrator] Se eliminaron ${removed} disparadores previos.`);
    return { success: true, removedTriggers: removed };
  },

  /**
   * Obtiene el estado actual de las colas y contadores de los agentes.
   */
  getStatus() {
    const pendingMatching = ReconciliationAgent._getPendingQueue();
    const processed = DteIngestionAgent._getProcessedMap();

    let isTriggerActive = false;
    try {
      const triggers = ScriptApp.getProjectTriggers();
      isTriggerActive = triggers.some(t => t.getHandlerFunction() === 'triggerEjecutarAgentesAutonomos');
    } catch (eTrig) {}

    return {
      pendingMatchingCount: pendingMatching.length,
      processedHistoryCount: Object.keys(processed).length,
      isTriggerActive: isTriggerActive,
      pendingMatchingPreview: pendingMatching.slice(0, 5).map(d => ({ serial: d.serial, poNumber: d.poNumber, supplier_name: d.supplier_name, amount_net: d.amount_net })),
      lastRun: this._getLastRun()
    };
  },

  /**
   * Consulta y concilia una Orden de Compra específica a petición del usuario.
   * Ejecuta la conciliación con el Agente Conciliador en BigQuery y Axteroid.
   * @param {string} poInput Número de OC (ej. 526150 o PO526150)
   * @returns {Object} Resultado estructurado con diagnóstico ejecutivo
   */
  reconcileSpecificPo(poInput) {
    if (!poInput) {
      return { success: false, error: 'Debe ingresar un número de Orden de Compra válido.' };
    }
    const cleanPo = poInput.toString().trim().toUpperCase().replace(/\s+/g, '');
    const formattedPo = cleanPo.startsWith('PO') ? cleanPo : ('PO' + cleanPo.replace(/^OC/i, ''));
    Logger.log(`🤖 [AgentOrchestrator] Solicitud de conciliación bajo demanda para ${formattedPo}...`);

    if (typeof apiConsolidateAndReconcilePo !== 'function') {
      return { success: false, error: 'Motor de conciliación consolidada no disponible en Codigo.gs.' };
    }

    const reconRes = apiConsolidateAndReconcilePo(formattedPo);
    if (!reconRes.success) {
      return { success: false, error: reconRes.error };
    }

    const recData = reconRes.data.reconciliacion || {};
    const poInfo = reconRes.data.po_info || {};
    const facturaConsolidada = reconRes.data.factura || {};
    const invoicesList = reconRes.data.invoices || [];

    const resumen = recData.resumen || {};
    const totalFacturadoNeto = Number(resumen.total_facturado_neto || 0);
    const totalRecepcionadoNeto = Number(resumen.total_recepcionado_neto || 0);
    const montoReclamar = Number(resumen.total_monto_a_reclamar || resumen.total_monto_reclamar || 0);
    // Misma cuadratura oficial que CruceEngine: el recepcionado de bodega incluye el impuesto interno (ILA),
    // por lo que el facturado comparable es neto + ILA. Se usa el valor ya calculado por el motor.
    const difMlMotor = Number(resumen.dif_ml);
    const difMl = (resumen.dif_ml !== undefined && resumen.dif_ml !== null && isFinite(difMlMotor))
      ? difMlMotor
      : Math.round(totalFacturadoNeto + Number(resumen.impuesto_interno_factura || 0) - totalRecepcionadoNeto);

    return {
      success: true,
      po: formattedPo,
      supplier_name: (facturaConsolidada.emisor && facturaConsolidada.emisor.razon_social) || poInfo.supplier_name || 'Proveedor',
      supplier_rut: (facturaConsolidada.emisor && facturaConsolidada.emisor.rut) || poInfo.supplier_tax_id || '-',
      almacen: poInfo.warehouse_name || 'CH_36_CD_Chile (Sociedad 6202)',
      invoices_count: invoicesList.length,
      invoices: invoicesList.map(inv => ({
        folio: inv.folio,
        monto_neto: inv.monto_neto,
        monto_total: inv.monto_total,
        fecha: inv.fecha,
        es_nc: inv.es_nc
      })),
      total_facturado_neto: totalFacturadoNeto,
      total_recepcionado_neto: totalRecepcionadoNeto,
      dif_ml: difMl,
      monto_a_reclamar: montoReclamar,
      desglose: {
        faltante_fisico: Number(resumen.total_faltante_recepcion || 0),
        descalce_precio: Number(resumen.total_descalce_precio || 0),
        no_en_oc: Number(resumen.total_no_en_oc || 0)
      },
      lineas_count: (recData.lineas || []).length,
      lineas_con_descalce: Number(resumen.lineas_con_descalce || 0),
      lineas_conformes: Number(resumen.lineas_conformes || 0),
      reconciliation_data: recData
    };
  }
};

/**
 * Función global de entrada para el Trigger de Google Apps Script.
 */
function triggerEjecutarAgentesAutonomos() {
  return AgentOrchestrator.runFullCycle();
}
