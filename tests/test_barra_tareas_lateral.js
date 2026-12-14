/**
 * Pruebas unitarias de la Barra Lateral de Tareas Conciliadas (Etapa 2 -> localStorage).
 * Verifica:
 *  1. Marcado HTML y estilos CSS en Index.html / Estilos.html (sin reintroducir texto "Paso 3").
 *  2. Registro secuencial (#1, #2, #3...) al completar conciliaciones SKU x SKU.
 *  3. Deduplicación al recalcular misma PO preservando orden #N y estado de gestión.
 *  4. Semáforo (descalce / conforme / favorable), total Dif ML acumulado y conteo de gestión.
 *  5. Estados de avance (Pendiente / Revisada / Planilla descargada / Reclamada) y auto-avance al descargar planilla.
 *  6. Filtros combinados (texto, semáforo y estado) y cambio de orden 1→N / N→1.
 *  7. Restauración en 1 clic (Etapa 2 + diferencias) sin invocar google.script.run ni duplicar tareas.
 *  8. Persistencia en localStorage, recarga y manejo seguro de QuotaExceededError.
 *  9. Colapso/expansión en escritorio y eliminación / limpieza del historial.
 *
 * Ejecutar: node tests/test_barra_tareas_lateral.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const WEB = path.resolve(__dirname, '..', 'apps-script-webapp');
const indexHtml = fs.readFileSync(path.join(WEB, 'Index.html'), 'utf8');
const estilosHtml = fs.readFileSync(path.join(WEB, 'Estilos.html'), 'utf8');
const modalSettingsHtml = fs.readFileSync(path.join(WEB, 'ModalSettings.html'), 'utf8');
const modalLoteHtml = fs.readFileSync(path.join(WEB, 'ModalLotePos.html'), 'utf8');
const jsBarraHtml = fs.readFileSync(path.join(WEB, 'JsBarraTareas.html'), 'utf8').replace(/\r\n/g, '\n');

const bloqueBarra = jsBarraHtml.replace(/^\s*<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '');
assert.ok(bloqueBarra.includes('function initBarraTareasLateral'), 'No se encontró initBarraTareasLateral en JsBarraTareas.html');

function crearEntorno(storageInicial, opts) {
  opts = opts || {};
  const store = Object.assign({}, storageInicial || {});
  const elementos = {};
  const toasts = [];
  const rendersPaso3 = [];
  const rpcCalls = [];

  function makeEl(id) {
    if (!elementos[id]) {
      const clases = new Set();
      const attrs = {};
      const listeners = {};
      elementos[id] = {
        id,
        value: '',
        textContent: '',
        innerHTML: '',
        title: '',
        className: '',
        disabled: false,
        style: {},
        classList: {
          add: (...c) => c.forEach(x => clases.add(x)),
          remove: (...c) => c.forEach(x => clases.delete(x)),
          contains: (c) => clases.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] || null,
        addEventListener: (evt, fn) => { (listeners[evt] = listeners[evt] || []).push(fn); },
        dispatch: (evt, eObj) => (listeners[evt] || []).forEach(fn => fn(eObj || {})),
        focus() { this._focused = true; },
        select() { this._selected = true; },
        onclick: null
      };
    }
    return elementos[id];
  }

  let quotaBudget = opts.quotaBytes || Infinity;
  const localStorageMock = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) {
      const str = String(v);
      if (str.length > quotaBudget) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store[k] = str;
    },
    removeItem(k) { delete store[k]; }
  };

  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    localStorage: localStorageMock,
    document: {
      getElementById: makeEl
    },
    window: {
      innerWidth: opts.innerWidth || 1440,
      confirm: () => true,
      addEventListener() {}
    },
    google: {
      script: {
        run: new Proxy({}, {
          get(_, prop) {
            return (...args) => { rpcCalls.push({ prop, args }); };
          }
        })
      }
    },
    showToast: (msg, type) => toasts.push({ msg, type }),
    irAPasoWizard: (paso) => { sandbox.__ultimoPaso = paso; },
    descargarPdf: () => {},
    descargarTextoComoArchivo: (filename, text, mime) => { sandbox.__ultimaDescarga = { filename, text, mime }; },
    renderizarPaso3Completo: (res, renderOpts) => {
      rendersPaso3.push({ res, opts: renderOpts });
      sandbox.wizardReconResult = res;
      sandbox.reconActiveResult = res;
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(`
    let wizardSelectedInvoice = null;
    let wizardAssociatedPo = null;
    let wizardReconResult = null;
    let reconActiveResult = null;
    let ultimaPlanillaGenerada = null;
    ${bloqueBarra}
    this.__getState = () => ({
      state: barraTareasState,
      activaId: barraTareasActivaId,
      colapsada: barraTareasColapsada,
      filtroSemaforo: barraTareasFiltroSemaforo,
      filtroEstado: barraTareasFiltroEstado,
      filtroTexto: barraTareasFiltroTexto,
      wizardSelectedInvoice,
      wizardAssociatedPo,
      wizardReconResult,
      ultimaPlanillaGenerada
    });
    this.__setWizard = (inv, po, planilla) => {
      wizardSelectedInvoice = inv;
      wizardAssociatedPo = po;
      ultimaPlanillaGenerada = planilla || null;
    };
    this.__setFiltros = (sem, est, txt) => {
      barraTareasFiltroSemaforo = sem;
      barraTareasFiltroEstado = est;
      barraTareasFiltroTexto = txt;
    };
  `, sandbox);

  sandbox.initBarraTareasLateral();
  return { sandbox, store, elementos, el: makeEl, toasts, rendersPaso3, rpcCalls };
}

function makeRecon({ po, folio, proveedor, rut, difMl, montoReclamar, lineasTotal, lineasDescalce, docsCount, poItemsCount }) {
  const docs = Array.from({ length: docsCount || 1 }, (_, i) => ({
    folio: String(100000 + i),
    monto_neto: 50000,
    po_data: { huge_redundant_blob: 'X'.repeat(500) }
  }));
  const lineas = Array.from({ length: lineasTotal || 2 }, (_, i) => ({
    sku: 'SKU-' + i,
    descripcion: 'Producto ' + i,
    monto_reclamar: i < (lineasDescalce || 0) ? 1000 : 0
  }));
  return {
    po_number: po,
    folio_factura: folio,
    proveedor_nombre: proveedor || 'Empresas Carozzi S.A.',
    proveedor_rut: rut || '96591040-9',
    almacen: 'CH_36_CD_Chile (Sociedad 6202)',
    total_facturado_neto: 200000,
    total_recepcionado_neto: 200000 - difMl,
    dif_ml: difMl,
    total_monto_reclamar: montoReclamar !== undefined ? montoReclamar : Math.max(0, difMl),
    lineas,
    lineas_con_descalce: lineasDescalce || 0,
    lineas_conformes: (lineasTotal || 2) - (lineasDescalce || 0),
    invoices_source: docs,
    po_data: {
      po_order_id: po,
      warehouse_name: 'CH_36_CD_Chile (Sociedad 6202)',
      items: Array.from({ length: poItemsCount || 2 }, (_, j) => ({ sku_id: 'SKU-' + j }))
    }
  };
}

let ok = 0;
function test(nombre, fn) {
  try {
    fn();
    ok++;
    console.log('  OK   ' + nombre);
  } catch (e) {
    console.error('  FAIL ' + nombre + '\n       ' + e.message);
    process.exitCode = 1;
  }
}

console.log('=== PRUEBAS BARRA LATERAL DE TAREAS CONCILIADAS ===');

test('Index.html unifica barra superior, incluye barra lateral modular + lote + SVG liviano y cero "Paso 3"', () => {
  assert.ok(/id="workspaceShell"/.test(indexHtml));
  assert.ok(/id="barraTareasLateral"/.test(indexHtml));
  assert.ok(/id="btnToggleBarraTareas"/.test(indexHtml));
  assert.ok(/id="btnNuevaConsultaBarraTareas"/.test(indexHtml));
  assert.ok(/id="btnAbrirLotePos"/.test(indexHtml));
  assert.ok(/id="btnExportarResumenTareas"/.test(indexHtml));
  assert.ok(/id="btnExportarBackupTareas"/.test(indexHtml));
  assert.ok(/id="btnImportarBackupTareas"/.test(indexHtml));
  assert.ok(/id="btnColapsarBarraTareas"/.test(indexHtml));
  assert.ok(/id="btnExpandirBarraFlotante"/.test(indexHtml));
  assert.ok(/id="listaBarraTareas"/.test(indexHtml));
  assert.ok(/id="lblTareasTotalDifMl"/.test(indexHtml));
  assert.ok(/id="selFiltroEstadoTareas"/.test(indexHtml));
  assert.ok(/<\?!=\s*include\('JsBarraTareas'\);?\s*\?>/.test(indexHtml));
  assert.ok(/<\?!=\s*include\('ModalLotePos'\);?\s*\?>/.test(indexHtml));
  assert.ok(/<svg class="brand-logo-img"/.test(indexHtml), 'logo debe usar SVG inline liviano');
  assert.ok(!/data:image\/png;base64/.test(indexHtml), 'no debe conservar el PNG base64 pesado');
  assert.ok(!/class="app-navigation-bar"/.test(indexHtml), 'no debe duplicar la barra superior');
  assert.strictEqual((indexHtml.match(/Paso 3/g) || []).length, 0);
  assert.strictEqual((modalLoteHtml.match(/Paso 3/g) || []).length, 0);
  assert.ok(/id="cfgTokenHealthBadge"/.test(modalSettingsHtml));
  assert.ok(/\.task-sidebar\b/.test(estilosHtml));
  assert.ok(/\.sidebar-collapsed\b/.test(estilosHtml));
  assert.ok(/\.sync-status\b/.test(estilosHtml));
  assert.ok(/\.app-title\b/.test(estilosHtml));
  assert.ok(/\.p1-reconciled-pill\b/.test(estilosHtml));
  assert.ok(/\.token-health-badge\b/.test(estilosHtml));
});

test('botón "+ Nueva consulta" vuelve a Etapa 1 y enfoca el buscador', () => {
  const env = crearEntorno();
  env.el('btnNuevaConsultaBarraTareas').dispatch('click');
  assert.strictEqual(env.sandbox.__ultimoPaso, 1);
  assert.strictEqual(env.el('txtBuscarFactura')._focused, true);
});

test('registra conciliaciones en orden secuencial (#1, #2, #3), calcula semáforo y Dif ML acumulado', () => {
  const env = crearEntorno();

  const r1 = makeRecon({ po: 'PO517979', folio: 'Consolidado (8 Facturas)', difMl: 9680087, lineasTotal: 20, lineasDescalce: 5, docsCount: 8 });
  env.sandbox.__setWizard({ folio: r1.folio_factura, is_consolidado: true, emisor: { rut: r1.proveedor_rut, razon_social: r1.proveedor_nombre }, totales: { total: 200000 }, invoices_source: r1.invoices_source }, r1.po_data);
  env.sandbox.registrarConciliacionEnBarraTareas(r1);

  const r2 = makeRecon({ po: 'PO518529', folio: '22586699', difMl: 0, montoReclamar: 0, lineasTotal: 4, lineasDescalce: 0, docsCount: 1 });
  env.sandbox.__setWizard({ folio: r2.folio_factura, is_consolidado: false, emisor: { rut: r2.proveedor_rut, razon_social: r2.proveedor_nombre }, totales: { total: 200000 } }, r2.po_data);
  env.sandbox.registrarConciliacionEnBarraTareas(r2);

  const r3 = makeRecon({ po: 'PO521534', folio: 'Consolidado (2 Facturas)', proveedor: 'Coca-Cola Embonor S.A.', difMl: -50000, montoReclamar: 0, lineasTotal: 6, lineasDescalce: 0, docsCount: 2 });
  env.sandbox.__setWizard({ folio: r3.folio_factura, is_consolidado: true, emisor: { rut: '93281000-K', razon_social: r3.proveedor_nombre }, totales: { total: 200000 }, invoices_source: r3.invoices_source }, r3.po_data);
  env.sandbox.registrarConciliacionEnBarraTareas(r3);

  const st = env.sandbox.__getState();
  assert.strictEqual(st.state.items.length, 3);
  assert.deepStrictEqual(Array.from(st.state.items.map(i => i.orden)), [1, 2, 3]);
  assert.deepStrictEqual(Array.from(st.state.items.map(i => i.semaforo)), ['descalce', 'conforme', 'favorable']);
  assert.strictEqual(env.el('badgeToggleTareasCount').textContent, '3');
  assert.strictEqual(env.el('lblTareasResumenSemaforo').textContent, '1 descalce · 2 conformes');
  // 9.680.087 - 50.000 = 9.630.087
  assert.ok(env.el('lblTareasTotalDifMl').textContent.includes('9.630.087') || env.el('lblTareasTotalDifMl').textContent.includes('9,630,087'));
  // Verificar que los snapshots quitaron el po_data duplicado dentro de invoices_source
  assert.strictEqual(st.state.items[0].snapshot.reconResult.invoices_source[0].po_data, undefined);
});

test('recalcular la misma PO actualiza en sitio sin duplicar ni perder #orden ni estado de gestión', () => {
  const env = crearEntorno();
  const r1 = makeRecon({ po: 'PO517979', folio: 'Consolidado (8 Facturas)', difMl: 100000, lineasTotal: 10, lineasDescalce: 2, docsCount: 8 });
  env.sandbox.__setWizard({ folio: r1.folio_factura, is_consolidado: true, emisor: { rut: r1.proveedor_rut, razon_social: r1.proveedor_nombre }, totales: { total: 200000 }, invoices_source: r1.invoices_source }, r1.po_data);
  const t1 = env.sandbox.registrarConciliacionEnBarraTareas(r1);
  env.sandbox.cambiarEstadoTareaBarraLateral(t1.id, 'revisada');

  // Recalcular misma PO con monto actualizado
  const r1Actualizada = makeRecon({ po: 'PO517979', folio: 'Consolidado (8 Facturas)', difMl: 125000, lineasTotal: 10, lineasDescalce: 3, docsCount: 8 });
  env.sandbox.registrarConciliacionEnBarraTareas(r1Actualizada);

  const st = env.sandbox.__getState();
  assert.strictEqual(st.state.items.length, 1);
  assert.strictEqual(st.state.items[0].orden, 1);
  assert.strictEqual(st.state.items[0].dif_ml, 125000);
  assert.strictEqual(st.state.items[0].estado_gestion, 'revisada');
});

test('estados de avance y auto-promoción a planilla_descargada sin degradar reclamada', () => {
  const env = crearEntorno();
  const r = makeRecon({ po: 'PO524064', folio: '998877', difMl: 40228, lineasTotal: 3, lineasDescalce: 1 });
  env.sandbox.__setWizard({ folio: r.folio_factura, is_consolidado: false, emisor: { rut: r.proveedor_rut, razon_social: r.proveedor_nombre }, totales: { total: 200000 } }, r.po_data);
  const t = env.sandbox.registrarConciliacionEnBarraTareas(r);
  assert.strictEqual(t.estado_gestion, 'pendiente');

  env.sandbox.marcarPlanillaGeneradaEnTareaActiva({ url: 'https://docs.google.com/spreadsheets/d/abc', po_number: 'PO524064' });
  assert.strictEqual(env.sandbox.__getState().state.items[0].estado_gestion, 'planilla_descargada');
  assert.strictEqual(env.sandbox.__getState().state.items[0].planilla_info.url, 'https://docs.google.com/spreadsheets/d/abc');

  env.sandbox.cambiarEstadoTareaBarraLateral(t.id, 'reclamada');
  env.sandbox.marcarPlanillaGeneradaEnTareaActiva(null);
  assert.strictEqual(env.sandbox.__getState().state.items[0].estado_gestion, 'reclamada', 'no debe degradar estado reclamada');
  assert.strictEqual(env.el('lblTareasProgresoGestion').textContent, '1 / 1');
});

test('filtros por texto, semáforo y estado + orden 1→N y N→1', () => {
  const env = crearEntorno();
  const t1 = env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO100001', folio: '111', proveedor: 'Carozzi', difMl: 50000, lineasDescalce: 1 }));
  const t2 = env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO100002', folio: '222', proveedor: 'Embonor', difMl: 0, montoReclamar: 0, lineasDescalce: 0 }));
  env.sandbox.cambiarEstadoTareaBarraLateral(t2.id, 'reclamada');

  env.sandbox.__setFiltros('descalce', 'todos', '');
  assert.deepStrictEqual(Array.from(env.sandbox.obtenerTareasFiltradasYOrdenadas().map(i => i.po_number)), ['PO100001']);

  env.sandbox.__setFiltros('conforme', 'reclamada', 'embonor');
  assert.deepStrictEqual(Array.from(env.sandbox.obtenerTareasFiltradasYOrdenadas().map(i => i.po_number)), ['PO100002']);

  env.sandbox.__setFiltros('todos', 'todos', '');
  assert.deepStrictEqual(Array.from(env.sandbox.obtenerTareasFiltradasYOrdenadas().map(i => i.orden)), [1, 2]);
  env.el('btnOrdenBarraTareas').dispatch('click');
  assert.deepStrictEqual(Array.from(env.sandbox.obtenerTareasFiltradasYOrdenadas().map(i => i.orden)), [2, 1]);
  assert.strictEqual(env.el('btnOrdenBarraTareas').textContent, 'N→1');
});

test('reabrir tarea en 1 clic restaura Etapa 2 + diferencias sin llamar a BigQuery ni duplicar historial', () => {
  const env = crearEntorno();
  const r1 = makeRecon({ po: 'PO517979', folio: 'Consolidado (8 Facturas)', difMl: 9680087, lineasTotal: 5, lineasDescalce: 2, docsCount: 8 });
  env.sandbox.__setWizard({ folio: r1.folio_factura, is_consolidado: true, emisor: { rut: r1.proveedor_rut, razon_social: r1.proveedor_nombre }, totales: { total: 22068769 }, invoices_source: r1.invoices_source }, r1.po_data, { url: 'https://sheets.example/517979', po_number: 'PO517979' });
  const t1 = env.sandbox.registrarConciliacionEnBarraTareas(r1);

  const r2 = makeRecon({ po: 'PO521015', folio: '777888', proveedor: 'Ideal S.A.', difMl: 0, montoReclamar: 0, lineasTotal: 3, lineasDescalce: 0 });
  env.sandbox.__setWizard({ folio: r2.folio_factura, is_consolidado: false, emisor: { rut: '82623500-4', razon_social: 'Ideal S.A.' }, totales: { total: 500000 } }, r2.po_data, null);
  env.sandbox.registrarConciliacionEnBarraTareas(r2);

  // Reabrir #1
  env.sandbox.abrirTareaDesdeBarraLateral(t1.id);

  assert.strictEqual(env.rpcCalls.length, 0, 'NO debe consultar BigQuery/Apps Script al reabrir');
  assert.strictEqual(env.rendersPaso3.length, 1);
  assert.strictEqual(env.rendersPaso3[0].opts.desdeHistorial, true);
  assert.strictEqual(env.rendersPaso3[0].res.po_number, 'PO517979');
  assert.strictEqual(env.rendersPaso3[0].res.po_data.po_order_id, 'PO517979');
  assert.strictEqual(env.el('p2PoNumero').textContent, 'PO517979');
  assert.strictEqual(env.sandbox.__getState().ultimaPlanillaGenerada.url, 'https://sheets.example/517979');
  assert.strictEqual(env.sandbox.__getState().state.items.length, 2, 'No debe duplicar tareas al restaurar');
});

test('persiste en localStorage al recargar y sobrevive a QuotaExceededError compactando snapshots', () => {
  const env1 = crearEntorno();
  env1.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO530001', folio: '101', difMl: 12000, lineasDescalce: 1, poItemsCount: 15 }));
  env1.sandbox.toggleBarraTareasLateral(false); // colapsar en escritorio

  // Recargar nueva instancia con el mismo storage
  const env2 = crearEntorno(env1.store);
  assert.strictEqual(env2.sandbox.__getState().state.items.length, 1);
  assert.strictEqual(env2.sandbox.__getState().state.items[0].po_number, 'PO530001');
  assert.strictEqual(env2.sandbox.__getState().colapsada, true);
  assert.ok(env2.el('workspaceShell').classList.contains('sidebar-collapsed'));

  // Simular cuota estricta que obliga a compactar snapshots antiguos sin lanzar excepción
  const envQuota = crearEntorno(null, { quotaBytes: 2400 });
  envQuota.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO530010', folio: '201', difMl: 5000, lineasTotal: 2, lineasDescalce: 1, poItemsCount: 60 }));
  envQuota.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO530011', folio: '202', difMl: 8000, lineasTotal: 2, lineasDescalce: 1, poItemsCount: 5 }));
  assert.ok(envQuota.sandbox.__getState().state.items.length >= 1, 'Debe conservar al menos la tarea activa sin crashear');
});

test('eliminar tarea individual y limpiar historial reinicia el contador', () => {
  const env = crearEntorno();
  const t1 = env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO540001', folio: '301', difMl: 1000, lineasDescalce: 1 }));
  env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO540002', folio: '302', difMl: 0, montoReclamar: 0, lineasDescalce: 0 }));

  env.sandbox.eliminarTareaBarraLateral(t1.id);
  assert.strictEqual(env.sandbox.__getState().state.items.length, 1);

  env.sandbox.limpiarBarraTareasLateral();
  assert.strictEqual(env.sandbox.__getState().state.items.length, 0);
  assert.strictEqual(env.sandbox.__getState().state.nextOrden, 1);
  assert.strictEqual(env.el('btnLimpiarBarraTareas').disabled, true);
});

test('notas por tarea: guarda, persiste al recalcular, filtra por texto y renderiza vista previa', () => {
  const env = crearEntorno();
  const r = makeRecon({ po: 'PO550100', folio: '777', proveedor: 'Nestlé Chile S.A.', difMl: 45000, lineasDescalce: 1 });
  const t = env.sandbox.registrarConciliacionEnBarraTareas(r);
  env.sandbox.editarNotaTareaBarraLateral(t.id, 'NC solicitada por correo ticket #9821');

  assert.strictEqual(env.sandbox.__getState().state.items[0].nota, 'NC solicitada por correo ticket #9821');
  assert.ok(env.el('listaBarraTareas').innerHTML.includes('ticket #9821'));

  // Recalcular misma PO preserva la nota
  env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO550100', folio: '777', proveedor: 'Nestlé Chile S.A.', difMl: 48000, lineasDescalce: 1 }));
  assert.strictEqual(env.sandbox.__getState().state.items[0].nota, 'NC solicitada por correo ticket #9821');

  // El buscador de la barra lateral encuentra por texto dentro de la nota
  env.sandbox.__setFiltros('todos', 'todos', '9821');
  assert.strictEqual(env.sandbox.obtenerTareasFiltradasYOrdenadas().length, 1);
});

test('exportación de resumen de sesión: genera CSV UTF-8 BOM y neutraliza fórmulas maliciosas', () => {
  const env = crearEntorno();
  const t = env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({
    po: 'PO551001', folio: '888', proveedor: '=HYPERLINK("http://evil")', difMl: 15000, lineasDescalce: 2
  }));
  env.sandbox.editarNotaTareaBarraLateral(t.id, '+CMD|calc');

  const csv = env.sandbox.construirCsvResumenBarraTareas();
  assert.ok(csv.startsWith('\uFEFFOrden;OC;Modo;'), 'debe incluir BOM UTF-8 y cabeceras con punto y coma');
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'), 'debe neutralizar fórmulas en campos de texto');
  assert.ok(csv.includes('"\'+CMD|calc"'), 'debe neutralizar fórmulas en notas');

  env.sandbox.exportarResumenSesionBarraTareas();
  assert.ok(env.sandbox.__ultimaDescarga && env.sandbox.__ultimaDescarga.filename.endsWith('.csv'));
});

test('respaldo e importación JSON: merge sin duplicados, valida esquema y actualiza nextOrden', () => {
  const env1 = crearEntorno();
  const t1 = env1.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO552001', folio: '11', difMl: 10000, lineasDescalce: 1 }));
  env1.sandbox.cambiarEstadoTareaBarraLateral(t1.id, 'reclamada');
  env1.sandbox.editarNotaTareaBarraLateral(t1.id, 'Respaldada ok');
  const backupJson = JSON.stringify(env1.sandbox.construirPayloadBackupBarraTareas());

  const env2 = crearEntorno();
  env2.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO552002', folio: '22', difMl: 0, montoReclamar: 0, lineasDescalce: 0 }));

  const badRes = env2.sandbox.importarBackupJsonBarraTareas('{invalido');
  assert.strictEqual(badRes.ok, false);

  const okRes = env2.sandbox.importarBackupJsonBarraTareas(backupJson);
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(okRes.imported, 1);
  assert.strictEqual(okRes.total, 2);

  // Re-importar el mismo respaldo actualiza sin duplicar
  const reRes = env2.sandbox.importarBackupJsonBarraTareas(backupJson);
  assert.strictEqual(reRes.imported, 0);
  assert.strictEqual(reRes.updated, 1);
  assert.strictEqual(reRes.total, 2);
  const restored = env2.sandbox.buscarTareaEnBarraPorPoOFolio('0000552001', '11');
  assert.ok(restored && restored.estado_gestion === 'reclamada' && restored.nota === 'Respaldada ok');
});

test('búsqueda cruzada para badges en Etapa 1 y parser de lote Multi-PO', () => {
  const env = crearEntorno();
  env.sandbox.registrarConciliacionEnBarraTareas(makeRecon({ po: 'PO517979', folio: 'Consolidado (8 Facturas)', difMl: 50000, lineasDescalce: 2, docsCount: 8 }));

  const hit1 = env.sandbox.buscarTareaEnBarraPorPoOFolio('517979', '22586659');
  const hit2 = env.sandbox.buscarTareaEnBarraPorPoOFolio('0000517979', '');
  const miss = env.sandbox.buscarTareaEnBarraPorPoOFolio('PO999999', '12345');
  assert.ok(hit1 && hit1.orden === 1);
  assert.ok(hit2 && hit2.orden === 1);
  assert.strictEqual(miss, null);

  const parsed = env.sandbox.parsearListaPosLote('PO521534, 0000517979\nOC-524332; 521534 texto_invalido 12\tPO519527');
  assert.deepStrictEqual(Array.from(parsed.pos), ['PO521534', 'PO517979', 'PO524332', 'PO519527']);
  assert.strictEqual(parsed.truncated, false);

  // Límite máximo de 25 POs por lote
  const many = Array.from({ length: 30 }, (_, i) => String(500000 + i)).join('\n');
  const capped = env.sandbox.parsearListaPosLote(many);
  assert.strictEqual(capped.pos.length, 25);
  assert.strictEqual(capped.truncated, true);
  assert.strictEqual(capped.totalDetected, 30);
});

console.log('\n' + ok + ' pruebas OK' + (process.exitCode ? ' (hay fallas)' : ''));
