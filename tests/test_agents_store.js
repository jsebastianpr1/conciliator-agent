/**
 * Prueba de AgentStore y del flujo de ingesta/cola de AutonomousAgents.gs
 * con un PropertiesService simulado que respeta el límite real de ~9 KB por valor.
 * Uso: node tests/test_agents_store.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const MAX_VALUE = 9 * 1024;

function makeProps() {
  const store = {};
  const check = (k, v) => {
    if (String(v).length > MAX_VALUE) throw new Error('Argumento demasiado grande: ' + k);
  };
  return {
    _store: store,
    getProperty: k => (k in store ? store[k] : null),
    setProperty: (k, v) => { check(k, v); store[k] = String(v); },
    setProperties: o => { Object.keys(o).forEach(k => check(k, o[k])); Object.assign(store, o); },
    deleteProperty: k => { delete store[k]; }
  };
}

function loadAgents(extra) {
  const props = makeProps();
  const logs = [];
  const sandbox = Object.assign({
    PropertiesService: { getScriptProperties: () => props, getUserProperties: () => makeProps() },
    Logger: { log: m => logs.push(m) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({}) },
    parseMontoClean: v => Number(v) || 0,
    console, JSON, Math, Date, Object, Array, Set, Number, String
  }, extra || {});
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script-webapp', 'AutonomousAgents.gs'), 'utf8');
  // Las const de nivel superior no quedan en el sandbox: se exponen explícitamente
  vm.runInContext(code + '\n;this.__x = { AGENTS_CONFIG, AgentStore, DteIngestionAgent, ReconciliationAgent, AgentOrchestrator };', sandbox);
  return Object.assign({ props, logs, sandbox }, sandbox.__x);
}

// Los objetos creados dentro del vm tienen otro prototipo: se comparan por JSON
const deepEq = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
let ok = 0;
const test = (name, fn) => { fn(); ok++; console.log('OK  ' + name); };

// Factura grande: 60 líneas de ~250 caracteres = ~15 KB (supera el límite de 9 KB de una propiedad)
const bigDoc = (serial, po) => ({
  docId: 'do_' + serial, serial: String(serial), type: 'CL33', poNumber: po, hasPo: true,
  amount_net: 1000000, amount_total: 1190000, iva: 190000, impuesto_interno: 0,
  parsedItems: Array.from({ length: 60 }, (_, i) => ({ codigo: 'C' + i, descripcion: 'x'.repeat(180), cantidad_facturada: 1, precio_facturado: 100 }))
});

test('AgentStore: JSON de 40 KB hace ida y vuelta sin superar 9 KB por propiedad', () => {
  const a = loadAgents();
  const data = { arr: Array.from({ length: 4000 }, (_, i) => 'valor-' + i) };
  a.AgentStore.writeJson('PRUEBA', data);
  deepEq(a.AgentStore.readJson('PRUEBA', null), data);
  assert.ok(Number(a.props.getProperty('PRUEBA_N')) > 4);
});

test('AgentStore: reescribir con menos datos borra los trozos sobrantes', () => {
  const a = loadAgents();
  a.AgentStore.writeJson('P', { a: 'x'.repeat(30000) });
  a.AgentStore.writeJson('P', { a: 'y' });
  assert.strictEqual(a.props.getProperty('P_N'), '1');
  assert.strictEqual(a.props.getProperty('P_1'), null);
  deepEq(a.AgentStore.readJson('P', null), { a: 'y' });
});

test('AgentStore: lee el formato anterior (una sola propiedad) y lo migra al escribir', () => {
  const a = loadAgents();
  a.props.setProperty('AGENTS_PENDING_QUEUE', JSON.stringify([{ serial: '1' }]));
  deepEq(a.ReconciliationAgent._getPendingQueue(), [{ serial: '1' }]);
  a.ReconciliationAgent._savePendingQueue([{ serial: '1' }, { serial: '2' }]);
  assert.strictEqual(a.props.getProperty('AGENTS_PENDING_QUEUE'), null);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 2);
});

test('Cola: una factura de ~15 KB se guarda completa (antes fallaba por el límite de 9 KB)', () => {
  const a = loadAgents();
  const acc = a.DteIngestionAgent._appendPendingQueue([bigDoc(1, 'PO1'), bigDoc(2, 'PO2')]);
  assert.strictEqual(acc.size, 2);
  const q = a.ReconciliationAgent._getPendingQueue();
  assert.strictEqual(q.length, 2);
  assert.strictEqual(q[0].parsedItems.length, 60);
});

test('Cola: no duplica por folio y los ya encolados cuentan como aceptados', () => {
  const a = loadAgents();
  a.DteIngestionAgent._appendPendingQueue([bigDoc(1, 'PO1')]);
  const acc = a.DteIngestionAgent._appendPendingQueue([bigDoc(1, 'PO1'), bigDoc(2, 'PO2')]);
  assert.ok(acc.has('1') && acc.has('2'));
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 2);
});

test('Cola: lo que excede el tope no se acepta (queda sin marcar para reintento)', () => {
  const a = loadAgents();
  a.AGENTS_CONFIG.STORAGE.MAX_QUEUE_CHARS = 20000; // ~1 factura de 15 KB
  const acc = a.DteIngestionAgent._appendPendingQueue([bigDoc(1, 'PO1'), bigDoc(2, 'PO2'), bigDoc(3, 'PO3')]);
  assert.strictEqual(acc.size, 1);
  assert.ok(acc.has('1'));
});

test('Cola: si el guardado falla, no se acepta ningún folio', () => {
  const a = loadAgents();
  a.props.setProperties = () => { throw new Error('cuota excedida'); };
  const acc = a.DteIngestionAgent._appendPendingQueue([bigDoc(1, 'PO1')]);
  assert.strictEqual(acc.size, 0);
});

test('Mapa de procesados: 1000 entradas caben y vuelven con el mismo formato', () => {
  const a = loadAgents();
  const map = {};
  for (let i = 0; i < 1000; i++) map['CL33_' + (22000000 + i)] = i % 5 === 0 ? { status: 'NO_PO_REFERENCE' } : { status: 'QUEUED_FOR_MATCHING', po: 'PO' + (520000 + i) };
  a.DteIngestionAgent._saveProcessedMap(map);
  assert.strictEqual(a.logs.filter(l => /Error guardando/.test(l)).length, 0);
  const back = a.DteIngestionAgent._getProcessedMap();
  assert.strictEqual(Object.keys(back).length, 1000);
  deepEq(back['CL33_22000000'], { status: 'NO_PO_REFERENCE' });
  deepEq(back['CL33_22000001'], { status: 'QUEUED_FOR_MATCHING', po: 'PO520001' });
});

test('Ingesta: los DTE que no caben en la cola NO se marcan como procesados', () => {
  const docs = [1, 2, 3].map(n => ({ id: 'do_' + n, serial: String(n), type: 'CL33', order_reference: 'PO' + n, amount_net: 1 }));
  const a = loadAgents({
    fetchRecentAxteroidInvoices: () => docs,
    fetchAxteroidXml: () => null
  });
  a.AGENTS_CONFIG.STORAGE.MAX_QUEUE_CHARS = 400; // cada documento liviano pesa ~200 caracteres: caben 1 o 2, no los 3
  const res = a.DteIngestionAgent.run({});
  assert.strictEqual(res.success, true);
  assert.ok(res.queue_overflow >= 1, 'debería haber overflow');
  const processed = a.DteIngestionAgent._getProcessedMap();
  const queued = a.ReconciliationAgent._getPendingQueue();
  assert.strictEqual(Object.keys(processed).length, queued.length);
  // el siguiente ciclo vuelve a intentar los que quedaron fuera
  const res2 = a.DteIngestionAgent.run({});
  assert.ok(res2.retrieved_from_api === 3 && res2.skipped_already_processed >= 1);
});

test('Último ciclo: se guarda un resumen que cabe en una propiedad aunque haya cientos de diferencias', () => {
  const a = loadAgents();
  const results = Array.from({ length: 300 }, (_, i) => ({
    serial: String(100 + i), poNumber: 'PO' + (500000 + i), supplier_name: 'Proveedor con nombre bastante largo ' + i,
    status: 'DISCREPANCY_PRICE', monto_a_reclamar: 1000 + i
  })).concat([{ serial: '9', status: 'MATCHED_PERFECT', monto_a_reclamar: 0 }]);
  a.AgentOrchestrator._saveLastRun({
    timestamp: '2026-11-18T10:00:00Z',
    ingestion: { success: true, retrieved_from_api: 300, newly_ingested: 300, queue_overflow: 0 },
    reconciliation: { processed: 301, perfect_matches: 1, discrepancies: 300, po_errors: 0, remaining_in_queue: 0, results }
  });
  const raw = a.props.getProperty('AGENTS_LAST_RUN');
  assert.ok(raw && raw.length <= 8000, 'tamaño ' + (raw && raw.length));
  const lr = a.AgentOrchestrator._getLastRun();
  assert.strictEqual(lr.flagged_total, 300);
  assert.ok(lr.flagged.length > 0 && lr.flagged.length <= 25);
  assert.ok(lr.flagged[0].monto >= lr.flagged[lr.flagged.length - 1].monto, 'ordenado por monto desc');
  assert.ok(!lr.flagged.some(f => f.status === 'MATCHED_PERFECT'));
  assert.strictEqual(a.AgentOrchestrator.getStatus().lastRun.flagged_total, 300);
});

// ---- Puntos 3 a 5: reintentos, clave por RUT y facturas sin detalle ----
const pdoc = (serial, po, extra) => Object.assign({
  docId: 'do_' + serial, serial: String(serial), type: 'CL33', supplier_tax_id: '76.1-K', poNumber: po,
  amount_net: 1000, amount_total: 1190, parsedItems: [{ codigo: 'A', cantidad_facturada: 1, precio_facturado: 1000 }]
}, extra || {});
const cruceOk = () => ({ resumen: { total_monto_a_reclamar: 0, total_facturado_neto: 1000, total_recepcionado_neto: 1000 } });

test('Reintento: una OC sin recepción vuelve a la cola y se concilia cuando aparece', () => {
  let poEncontrada = false;
  const a = loadAgents({
    getMassivePurchaseOrders: () => (poEncontrada ? { PO1: { po_found: true, items: [] } } : {}),
    getPurchaseOrderItems: () => (poEncontrada ? { po_found: true, items: [] } : { po_found: false }),
    ejecutarCruceSkuPorSku: cruceOk
  });
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1')]);
  const r1 = a.ReconciliationAgent.run({});
  assert.strictEqual(r1.po_errors, 0);
  assert.strictEqual(r1.retrying, 1);
  assert.strictEqual(r1.remaining_in_queue, 1);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue()[0]._intentos, 1);
  poEncontrada = true;
  const r2 = a.ReconciliationAgent.run({});
  assert.strictEqual(r2.perfect_matches, 1);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 0);
});

test('Reintento: agotados los intentos se informa como OC sin recepción y sale de la cola', () => {
  const a = loadAgents({
    getMassivePurchaseOrders: () => ({}),
    getPurchaseOrderItems: () => ({ po_found: false }),
    ejecutarCruceSkuPorSku: cruceOk
  });
  const max = a.AGENTS_CONFIG.RECONCILIATION.MAX_RETRIES;
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1')]);
  let r;
  for (let i = 0; i < max; i++) r = a.ReconciliationAgent.run({});
  assert.strictEqual(r.po_errors, 1);
  assert.strictEqual(r.retrying, 0);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 0);
  assert.strictEqual(r.results[0].retries_exhausted, true);
});

test('Reintento: un error inesperado no pierde la factura', () => {
  const a = loadAgents({
    getMassivePurchaseOrders: () => ({ PO1: { po_found: true, items: [] } }),
    ejecutarCruceSkuPorSku: () => { throw new Error('fallo transitorio'); }
  });
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1')]);
  const r = a.ReconciliationAgent.run({});
  assert.strictEqual(r.retrying, 1);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 1);
});

test('Reintento: lo que se reintenta no aparece como diferencia en el resumen del último ciclo', () => {
  const a = loadAgents({
    getMassivePurchaseOrders: () => ({}),
    getPurchaseOrderItems: () => ({ po_found: false }),
    ejecutarCruceSkuPorSku: cruceOk
  });
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1')]);
  a.AgentOrchestrator._saveLastRun({ timestamp: 't', ingestion: {}, reconciliation: a.ReconciliationAgent.run({}) });
  const lr = a.AgentOrchestrator._getLastRun();
  assert.strictEqual(lr.flagged_total, 0);
  assert.strictEqual(lr.reconciliation.retrying, 1);
});

test('RUT: el mismo folio de dos proveedores se encola por separado', () => {
  const a = loadAgents();
  const acc = a.DteIngestionAgent._appendPendingQueue([pdoc(100, 'PO1', { supplier_tax_id: '11-1' }), pdoc(100, 'PO2', { supplier_tax_id: '22-2' })]);
  assert.strictEqual(acc.size, 2);
  assert.strictEqual(a.ReconciliationAgent._getPendingQueue().length, 2);
});

test('RUT: en la ingesta el mismo folio de dos proveedores no se descarta, y no se repite al ciclo siguiente', () => {
  const docs = [
    { id: 'do_1', serial: '100', type: 'CL33', supplier_tax_id: '11-1', order_reference: 'PO1', amount_net: 1 },
    { id: 'do_2', serial: '100', type: 'CL33', supplier_tax_id: '22-2', order_reference: 'PO2', amount_net: 1 }
  ];
  const a = loadAgents({ fetchRecentAxteroidInvoices: () => docs, fetchAxteroidXml: () => null });
  const r1 = a.DteIngestionAgent.run({});
  assert.strictEqual(r1.newly_ingested, 2);
  const r2 = a.DteIngestionAgent.run({});
  assert.strictEqual(r2.newly_ingested, 0);
  assert.strictEqual(r2.skipped_already_processed, 2);
});

test('RUT: un procesado con la clave anterior (sin RUT) sigue contando como procesado', () => {
  const docs = [{ id: 'do_1', serial: '100', type: 'CL33', supplier_tax_id: '11-1', order_reference: 'PO1', amount_net: 1 }];
  const a = loadAgents({ fetchRecentAxteroidInvoices: () => docs, fetchAxteroidXml: () => null });
  a.DteIngestionAgent._saveProcessedMap({ 'CL33_100': { status: 'QUEUED_FOR_MATCHING', po: 'PO1' } });
  const r = a.DteIngestionAgent.run({});
  assert.strictEqual(r.newly_ingested, 0);
  assert.strictEqual(r.skipped_already_processed, 1);
});

test('Sin XML: no se inventan líneas desde la OC; se informa y se reintenta', () => {
  let cruzado = false;
  const a = loadAgents({
    getMassivePurchaseOrders: () => ({ PO1: { po_found: true, items: [{ sku_id: 'X', quantity_ordered: 5, cost_unit_lc: 10 }] } }),
    fetchAxteroidXml: () => null,
    ejecutarCruceSkuPorSku: () => { cruzado = true; return cruceOk(); }
  });
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1', { parsedItems: [] })]);
  const r = a.ReconciliationAgent.run({});
  assert.strictEqual(cruzado, false);
  assert.strictEqual(r.results[0].status, 'NO_INVOICE_LINES');
  assert.strictEqual(r.retrying, 1);
  assert.strictEqual(r.perfect_matches, 0);
});

test('Sin XML: si al reintentar el XML ya está disponible, se concilia con sus líneas reales', () => {
  let lineasUsadas = null;
  const a = loadAgents({
    getMassivePurchaseOrders: () => ({ PO1: { po_found: true, items: [] } }),
    fetchAxteroidXml: () => '<xml/>',
    parseDteXml: () => ({ items: [{ codigo: 'REAL', cantidad_facturada: 2, precio_facturado: 500 }] }),
    ejecutarCruceSkuPorSku: (inv) => { lineasUsadas = inv.items; return cruceOk(); }
  });
  a.ReconciliationAgent._savePendingQueue([pdoc(1, 'PO1', { parsedItems: [] })]);
  const r = a.ReconciliationAgent.run({});
  assert.strictEqual(r.perfect_matches, 1);
  assert.strictEqual(lineasUsadas[0].codigo, 'REAL');
});

console.log('\n' + ok + ' pruebas OK');
