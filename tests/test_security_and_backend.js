/**
 * Pruebas unitarias de endurecimiento de seguridad, backend y guardrails de Apps Script:
 *  1. AxteroidAPI.gs: cero JWT hardcodeado, getAxteroidToken estricto, salud JWT, retry/backoff y caché XML.
 *  2. BigQueryAPI.gs & Codigo.gs: consultas parametrizadas (parameterMode NAMED), cero BQ_KNOWN_POS y token_health.
 *  3. AutonomousAgents.gs: LockService contra triggers solapados y checkpoint por tiempo límite (deadlineMs).
 *  4. JavaScript.html: saneamiento XSS (escapeHtmlSeguro + toast sin innerHTML).
 *
 * Ejecutar: node tests/test_security_and_backend.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const WEB = path.resolve(__dirname, '..', 'apps-script-webapp');

function makeJwt(expEpochSec) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'test', exp: expEpochSec })).toString('base64url');
  return `${header}.${payload}.signature`;
}

function makeProps(initial) {
  const store = Object.assign({}, initial || {});
  return {
    _store: store,
    getProperty: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); },
    setProperties: o => { Object.assign(store, o); },
    deleteProperty: k => { delete store[k]; }
  };
}

function makeCache() {
  const store = {};
  return {
    _store: store,
    get: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    put: (k, v) => { store[k] = String(v); },
    remove: k => { delete store[k]; }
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

console.log('=== PRUEBAS DE SEGURIDAD, BACKEND Y GUARDRAILS ===');

test('Higiene de secretos: cero tokens JWT hardcodeados en apps-script-webapp', () => {
  const files = fs.readdirSync(WEB).filter(f => f.endsWith('.gs') || f.endsWith('.html'));
  files.forEach(file => {
    const content = fs.readFileSync(path.join(WEB, file), 'utf8');
    assert.ok(!/eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(content), `Token JWT encontrado en ${file}`);
  });
});

test('AxteroidAPI.gs: getAxteroidToken exige Script Properties y getAxteroidTokenHealth clasifica vencimiento', () => {
  const props = makeProps();
  const sandbox = {
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => makeCache() },
    Utilities: {
      base64Decode: s => Buffer.from(s, 'base64'),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
      sleep: () => {}
    },
    Logger: { log() {} },
    Date, Math, JSON, Object, Array, String, Number, Error
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(WEB, 'AxteroidAPI.gs'), 'utf8');
  vm.runInContext(code, sandbox);

  assert.throws(() => sandbox.getAxteroidToken(), /AXTEROID_TOKEN/);

  const hMissing = sandbox.getAxteroidTokenHealth('');
  assert.strictEqual(hMissing.status, 'MISSING');

  const nowSec = Math.floor(Date.now() / 1000);
  const hOk = sandbox.getAxteroidTokenHealth(makeJwt(nowSec + 60 * 86400));
  assert.strictEqual(hOk.status, 'OK');
  assert.strictEqual(hOk.valid_jwt, true);

  const hSoon = sandbox.getAxteroidTokenHealth(makeJwt(nowSec + 5 * 86400));
  assert.strictEqual(hSoon.status, 'EXPIRING_SOON');

  const hExp = sandbox.getAxteroidTokenHealth(makeJwt(nowSec - 3600));
  assert.strictEqual(hExp.status, 'EXPIRED');

  const hOpaque = sandbox.getAxteroidTokenHealth('opaque_api_key_without_dots');
  assert.strictEqual(hOpaque.status, 'OPAQUE');
});

test('AxteroidAPI.gs: callAxteroidApi reintenta 429/503 con backoff y fetchAxteroidXml usa caché', () => {
  const token = makeJwt(Math.floor(Date.now() / 1000) + 90 * 86400);
  const props = makeProps({ AXTEROID_TOKEN: token });
  const cache = makeCache();
  const sleeps = [];
  let fetchCalls = 0;
  const responses = [
    { code: 429, body: 'Too Many Requests' },
    { code: 503, body: 'Service Unavailable' },
    { code: 200, body: JSON.stringify({ ok: true, items: [1, 2] }) },
    { code: 200, body: '<DTE><Folio>123</Folio></DTE>' }
  ];

  const sandbox = {
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    Utilities: {
      base64Decode: s => Buffer.from(s, 'base64'),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
      sleep: ms => sleeps.push(ms)
    },
    UrlFetchApp: {
      fetch: () => {
        const r = responses[fetchCalls++] || { code: 200, body: '{}' };
        return { getResponseCode: () => r.code, getContentText: () => r.body };
      }
    },
    Logger: { log() {} },
    Date, Math, JSON, Object, Array, String, Number, Error
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(WEB, 'AxteroidAPI.gs'), 'utf8'), sandbox);

  const data = sandbox.callAxteroidApi('/test', { method: 'get' });
  assert.strictEqual(data.ok, true);
  assert.strictEqual(fetchCalls, 3, 'debe reintentar hasta tener 200');
  assert.strictEqual(sleeps.length, 3, '1 throttle inicial + 2 backoffs exponenciales');
  assert.strictEqual(sleeps[0], 210);
  assert.ok(sleeps[1] >= 400 && sleeps[2] >= 800, 'backoff debe escalar exponencialmente');

  const xml1 = sandbox.fetchAxteroidXml('doc_abc', 'ws_1');
  const xml2 = sandbox.fetchAxteroidXml('doc_abc', 'ws_1');
  assert.strictEqual(xml1, '<DTE><Folio>123</Folio></DTE>');
  assert.strictEqual(xml2, xml1);
  assert.strictEqual(fetchCalls, 4, 'la segunda lectura de XML debe servirse desde caché sin re-llamar UrlFetchApp');
});

test('BigQueryAPI.gs y Codigo.gs: parámetros NAMED en SQL, resolverProveedorBackend parametrizado y cero BQ_KNOWN_POS', () => {
  const bqCode = fs.readFileSync(path.join(WEB, 'BigQueryAPI.gs'), 'utf8');
  const codigoCode = fs.readFileSync(path.join(WEB, 'Codigo.gs'), 'utf8');

  assert.ok(!/const\s+BQ_KNOWN_POS\s*=/.test(codigoCode), 'Codigo.gs no debe tener overrides estáticos BQ_KNOWN_POS');
  assert.ok(/@patron/.test(codigoCode), 'resolverProveedorBackend debe usar parámetro @patron');
  assert.ok(/token_health\s*:/.test(codigoCode), 'apiGetSystemSettings debe exponer token_health');

  let capturedRequest = null;
  const sandbox = {
    BigQuery: {
      Jobs: {
        query: (req) => {
          capturedRequest = req;
          return {
            jobComplete: true,
            schema: { fields: [{ name: 'vendor_name' }] },
            rows: [{ f: [{ v: 'CAROZZI' }] }]
          };
        }
      }
    },
    Logger: { log() {} },
    JSON, Object, Array, String, Number, Boolean, Error
  };
  vm.createContext(sandbox);
  vm.runInContext(bqCode, sandbox);

  const param = sandbox.bqStringParam('patron', "%O'REILLY%");
  const rows = sandbox.executeBigQuerySql('SELECT vendor_name FROM t WHERE UPPER(vendor_name) LIKE @patron', 'peya-chile', [param]);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(capturedRequest.parameterMode, 'NAMED');
  assert.strictEqual(capturedRequest.queryParameters.length, 1);
  assert.strictEqual(capturedRequest.queryParameters[0].name, 'patron');
  assert.strictEqual(capturedRequest.queryParameters[0].parameterValue.value, "%O'REILLY%");
});

test('AutonomousAgents.gs: LockService evita ciclos solapados y deadlineMs hace checkpoint sin perder cola', () => {
  const props = makeProps();
  let lockShouldFail = true;
  let releaseCalls = 0;

  const loadEnv = (extra) => {
    const sb = Object.assign({
      PropertiesService: { getScriptProperties: () => props },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => !lockShouldFail,
          releaseLock: () => { releaseCalls++; }
        })
      },
      Logger: { log() {} },
      ScriptApp: { getProjectTriggers: () => [] },
      parseMontoClean: v => Number(v) || 0,
      Date, Math, JSON, Object, Array, Set, String, Number, Error
    }, extra || {});
    vm.createContext(sb);
    vm.runInContext(
      fs.readFileSync(path.join(WEB, 'AutonomousAgents.gs'), 'utf8') +
      '\n;this.__a = { AgentOrchestrator, ReconciliationAgent, DteIngestionAgent };',
      sb
    );
    return sb.__a;
  };

  // 1. Lock ocupado -> omite limpiamente
  const aBusy = loadEnv();
  const resBusy = aBusy.AgentOrchestrator.runFullCycle({ lockWaitMs: 0 });
  assert.strictEqual(resBusy.skipped, true);
  assert.strictEqual(resBusy.reason, 'LOCK_BUSY');
  assert.strictEqual(releaseCalls, 0);

  // 2. Lock libre -> ejecuta y libera incluso si falla ingesta
  lockShouldFail = false;
  const aOk = loadEnv({
    fetchRecentAxteroidInvoices: () => [],
    getMassivePurchaseOrders: () => ({})
  });
  const resOk = aOk.AgentOrchestrator.runFullCycle({ lockWaitMs: 0 });
  assert.strictEqual(resOk.ingestion.success, true);
  assert.strictEqual(releaseCalls, 1, 'debe liberar LockService en finally');

  // 3. Checkpoint de tiempo en ReconciliationAgent devuelve remanente a la cola sin perder DTEs
  let calls = 0;
  let nowFake = 100000;
  const aTime = loadEnv({
    Date: Object.assign(function FakeDate() { return new Date(nowFake); }, { now: () => nowFake }),
    getMassivePurchaseOrders: () => ({
      PO1: { po_found: true, items: [] },
      PO2: { po_found: true, items: [] },
      PO3: { po_found: true, items: [] }
    }),
    ejecutarCruceSkuPorSku: () => {
      calls++;
      nowFake += 60000; // avanza 1 min tras procesar el 1er ítem
      return { resumen: { total_monto_a_reclamar: 0, total_facturado_neto: 100, total_recepcionado_neto: 100 }, lineas: [] };
    }
  });
  const item = (n) => ({
    docId: 'd' + n, serial: String(n), type: 'CL33', supplier_tax_id: '76-1', poNumber: 'PO' + n,
    amount_net: 100, amount_total: 119, parsedItems: [{ codigo: 'A', cantidad_facturada: 1, precio_facturado: 100 }]
  });
  aTime.ReconciliationAgent._savePendingQueue([item(1), item(2), item(3)]);
  const rec = aTime.ReconciliationAgent.run({ deadlineMs: 100000 + 30000 });
  assert.strictEqual(calls, 1, 'debe procesar 1 ítem y frenar al superar deadlineMs');
  assert.strictEqual(rec.processed, 1);
  assert.strictEqual(rec.timed_out_gracefully, true);
  assert.strictEqual(rec.deferred_count, 2);
  assert.strictEqual(rec.remaining_in_queue, 2);
  assert.deepStrictEqual(Array.from(aTime.ReconciliationAgent._getPendingQueue().map(x => x.serial)), ['2', '3']);
});

test('JavaScript.html: escapeHtmlSeguro neutraliza XSS y showToast no usa innerHTML', () => {
  const jsHtml = fs.readFileSync(path.join(WEB, 'JavaScript.html'), 'utf8');
  const m = jsHtml.match(/function escapeHtmlSeguro\(val\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(m, 'escapeHtmlSeguro debe existir en JavaScript.html');
  const fn = new Function('val', m[0] + '\nreturn escapeHtmlSeguro(val);');
  assert.strictEqual(fn('<img src=x onerror="alert(1)">\'&'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;');

  const toastBlock = jsHtml.match(/function showToast\(msg, type\)\s*\{[\s\S]*?document\.body\.appendChild\(toast\);/);
  assert.ok(toastBlock, 'showToast debe existir');
  assert.ok(!/toast\.innerHTML/.test(toastBlock[0]), 'showToast debe usar textContent en vez de innerHTML');
});

console.log('\n' + ok + ' pruebas OK' + (process.exitCode ? ' (hay fallas)' : ''));
