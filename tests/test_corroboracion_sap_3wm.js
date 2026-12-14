/**
 * Pruebas unitarias de la Corroboración Post-Cruce SKU x SKU contra
 * peya-datamarts-pro.dm_fintech.sap_report_3wm (Etapa 2 -> Gate Planilla + Barra Lateral).
 *
 * Ejecutar: node tests/test_corroboracion_sap_3wm.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const WEB = path.resolve(__dirname, '..', 'apps-script-webapp');
const indexHtml = fs.readFileSync(path.join(WEB, 'Index.html'), 'utf8');
const jsHtml = fs.readFileSync(path.join(WEB, 'JavaScript.html'), 'utf8').replace(/\r\n/g, '\n');
const bqGs = fs.readFileSync(path.join(WEB, 'BigQueryAPI.gs'), 'utf8');

const ini = jsHtml.indexOf('  // =========================================================================\n  // CORROBORACIÓN POST-CRUCE SKU x SKU');
const fin = jsHtml.indexOf('  let paso3FiltroActivo = \'todos\';');
assert.ok(ini > 0 && fin > ini, 'No se encontró el bloque de corroboración SAP 3WM en JavaScript.html');
const bloque3wm = jsHtml.slice(ini, fin);

function crearEntorno(opts) {
  opts = opts || {};
  const nodos = {};
  const toasts = [];
  const guardadosBarra = [];
  const rpcPending = [];

  function el(id) {
    if (!nodos[id]) {
      const clases = new Set();
      nodos[id] = {
        id,
        textContent: '',
        innerHTML: '',
        className: '',
        title: '',
        disabled: false,
        style: {},
        classList: {
          add: (...c) => c.forEach(x => clases.add(x)),
          remove: (...c) => c.forEach(x => clases.delete(x)),
          contains: c => clases.has(c)
        }
      };
    }
    return nodos[id];
  }

  const googleMock = opts.offline ? undefined : {
    script: {
      run: {
        withSuccessHandler(okFn) {
          return {
            withFailureHandler(errFn) {
              return {
                apiGetSap3wmReport(poNum, callOpts) {
                  rpcPending.push({ poNum, callOpts, ok: okFn, fail: errFn });
                }
              };
            }
          };
        }
      }
    }
  };

  const sandbox = {
    console: { warn() {}, log() {} },
    Date, Math, Number, String, Boolean, Array, Object, JSON,
    document: { getElementById: el },
    google: googleMock,
    showToast: (msg, type) => toasts.push({ msg, type }),
    registrarConciliacionEnBarraTareas: (res) => {
      guardadosBarra.push(JSON.parse(JSON.stringify(res)));
      return { id: 't_' + guardadosBarra.length, orden: guardadosBarra.length };
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(`
    let wizardReconResult = null;
    let reconActiveResult = null;
    let wizardAssociatedPo = null;
    let ultimaPlanillaGenerada = null;
    ${bloque3wm}
    this.__setActive = (res, po) => {
      wizardReconResult = res;
      reconActiveResult = res;
      wizardAssociatedPo = po || { po_order_id: res && res.po_number };
    };
  `, sandbox);

  return { sandbox, el, nodos, toasts, guardadosBarra, rpcPending };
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

console.log('=== PRUEBAS CORROBORACIÓN SAP 3WM (dm_fintech.sap_report_3wm) ===');

test('Index.html contiene tarjeta de corroboración SAP 3WM, botón de continuación y cero "Paso 3"', () => {
  assert.ok(/id="boxCorroboracionSap3wm"/.test(indexHtml));
  assert.ok(/id="badgeEstadoCorroboracion3wm"/.test(indexHtml));
  assert.ok(/id="btnContinuarConAdvertencia3wm"/.test(indexHtml));
  assert.ok(/id="btnReverificarSap3wm"/.test(indexHtml));
  assert.ok(/peya-datamarts-pro\.dm_fintech\.sap_report_3wm/.test(indexHtml));
  assert.strictEqual((indexHtml.match(/Paso 3/g) || []).length, 0);
});

test('CORROBORADO_OK (dentro de ±$100 CLP): bloquea mientras consulta y al cuadrar habilita planilla y guarda en barra lateral', () => {
  const env = crearEntorno();
  const res = { po_number: 'PO517979', dif_ml: 9680087, total_monto_reclamar: 9680087, lineas: [] };
  env.sandbox.__setActive(res);
  env.sandbox.iniciarCorroboracionSap3wmPostCruce(res);

  // Mientras la RPC está en vuelo: planilla bloqueada y barra lateral vacía
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), false);
  assert.strictEqual(env.el('btnBannerDescargarExcel').disabled, true);
  assert.strictEqual(env.el('btnExportarSoloDescalcesExcel').disabled, true);
  assert.strictEqual(env.el('btnBannerGenerarPlanilla').disabled, true);
  assert.strictEqual(env.el('btnExportarPlanillaFinanzas').disabled, true);
  assert.strictEqual(env.guardadosBarra.length, 0, 'no debe guardar en barra lateral antes de corroborar');
  assert.strictEqual(env.rpcPending.length, 1);
  assert.strictEqual(env.rpcPending[0].poNum, 'PO517979');

  // Respuesta SAP 3WM cuadrada (brecha de $37 CLP <= $100 CLP)
  env.rpcPending[0].ok({
    success: true,
    found: true,
    data: {
      found: true,
      total_difference: 9680050,
      total_invoice_associated_cost: 22068769,
      total_po_amount: 12388719,
      monto_aforo: 9680050,
      documento_aforo: 'AF-6202-01',
      status_aforo: 'APLICADO_SAP_3WM'
    }
  });

  assert.strictEqual(res.corroboracion_3wm.estado, 'CORROBORADO_OK');
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), true);
  assert.strictEqual(env.el('btnBannerDescargarExcel').disabled, false);
  assert.strictEqual(env.el('btnBannerGenerarPlanilla').disabled, false);
  assert.strictEqual(env.el('btnContinuarConAdvertencia3wm').style.display, 'none');
  assert.strictEqual(env.guardadosBarra.length, 1, 'debe guardar en barra lateral justo al corroborar');
  assert.strictEqual(env.guardadosBarra[0].corroboracion_3wm.estado, 'CORROBORADO_OK');
});

test('DIVERGENCIA Dif ML: mantiene bloqueo hasta confirmar advertencia visible, luego habilita planilla y guarda en barra', () => {
  const env = crearEntorno();
  const res = { po_number: 'PO521534', dif_ml: 559799, total_monto_reclamar: 559799, lineas: [] };
  env.sandbox.__setActive(res);
  env.sandbox.iniciarCorroboracionSap3wmPostCruce(res);

  env.rpcPending[0].ok({
    success: true,
    found: true,
    data: {
      found: true,
      total_difference: 410000,
      total_invoice_associated_cost: 2387107,
      total_po_amount: 1977107,
      monto_aforo: 0,
      status_aforo: 'NO_APLICA'
    }
  });

  // Divergencia de $149.799 CLP -> bloqueado con advertencia visible y botón continuar
  assert.strictEqual(res.corroboracion_3wm.estado, 'DIVERGENCIA');
  assert.strictEqual(res.corroboracion_3wm.brecha_clp, 149799);
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), false);
  assert.strictEqual(env.el('btnBannerDescargarExcel').disabled, true);
  assert.strictEqual(env.el('btnContinuarConAdvertencia3wm').style.display, 'inline-flex');
  assert.strictEqual(env.guardadosBarra.length, 0, 'NO debe guardar en barra lateral antes de confirmar advertencia');
  assert.ok(env.el('boxCorroboracionSap3wm').className.includes('is-warning'));

  // Analista decide continuar bajo advertencia visible
  env.sandbox.aprobarCorroboracionConAdvertencia();
  assert.strictEqual(res.corroboracion_3wm.estado, 'DIVERGENCIA_ACEPTADA');
  assert.strictEqual(res.corroboracion_3wm.advertencia, true, 'la advertencia debe permanecer visible');
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), true);
  assert.strictEqual(env.el('btnBannerDescargarExcel').disabled, false);
  assert.strictEqual(env.el('btnExportarSoloDescalcesExcel').disabled, false);
  assert.strictEqual(env.el('btnContinuarConAdvertencia3wm').style.display, 'none');
  assert.ok(env.el('boxCorroboracionSap3wm').className.includes('is-warning'), 'sigue mostrando estilo de advertencia visible');
  assert.strictEqual(env.guardadosBarra.length, 1, 'recién ahora guarda en barra lateral');
  assert.strictEqual(env.guardadosBarra[0].corroboracion_3wm.estado, 'DIVERGENCIA_ACEPTADA');
});

test('OC ausente en sap_report_3wm (delay diario SAP): muestra advertencia y permite continuar', () => {
  const env = crearEntorno();
  const res = { po_number: 'PO599999', dif_ml: 25000, total_monto_reclamar: 25000, lineas: [] };
  env.sandbox.__setActive(res);
  env.sandbox.iniciarCorroboracionSap3wmPostCruce(res);

  env.rpcPending[0].ok({ success: true, found: false, data: null });
  assert.strictEqual(res.corroboracion_3wm.estado, 'NO_ENCONTRADO');
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), false);
  assert.strictEqual(env.guardadosBarra.length, 0);

  env.sandbox.aprobarCorroboracionConAdvertencia();
  assert.strictEqual(res.corroboracion_3wm.estado, 'SIN_3WM_ACEPTADA');
  assert.strictEqual(env.sandbox.corroboracion3wmEstaHabilitada(res), true);
  assert.strictEqual(env.guardadosBarra.length, 1);
});

test('respuesta tardía de otra PO no pisa la corroboración actual ni dispara guardado erróneo', () => {
  const env = crearEntorno();
  const rA = { po_number: 'PO111111', dif_ml: 10000, lineas: [] };
  env.sandbox.__setActive(rA);
  env.sandbox.iniciarCorroboracionSap3wmPostCruce(rA);

  const rB = { po_number: 'PO222222', dif_ml: 20000, lineas: [] };
  env.sandbox.__setActive(rB);
  env.sandbox.iniciarCorroboracionSap3wmPostCruce(rB);

  // Llega tarde la respuesta de A
  env.rpcPending[0].ok({ success: true, found: true, data: { found: true, total_difference: 10000 } });
  assert.strictEqual(rB.corroboracion_3wm.estado, 'PENDIENTE', 'la respuesta tardía de A no debe alterar B');
  assert.strictEqual(env.guardadosBarra.length, 0);
});

test('restaurar tarea desde historial mantiene corroboración y descargas habilitadas sin llamar BigQuery', () => {
  const env = crearEntorno();
  const savedRes = {
    po_number: 'PO517979',
    dif_ml: 9680087,
    corroboracion_3wm: {
      estado: 'CORROBORADO_OK',
      habilitado: true,
      requiere_confirmacion: false,
      advertencia: false,
      dif_ml_cruce: 9680087,
      dif_ml_sap: 9680087,
      brecha_clp: 0,
      sap_3wm: { found: true, total_difference: 9680087, total_invoice_associated_cost: 22068769, total_po_amount: 12388682, monto_aforo: 9680087 }
    }
  };
  env.sandbox.__setActive(savedRes);
  env.sandbox.restaurarCorroboracionSap3wmDesdeHistorial(savedRes);
  assert.strictEqual(env.rpcPending.length, 0, 'NO debe re-consultar BigQuery al reabrir desde historial');
  assert.strictEqual(env.el('btnBannerDescargarExcel').disabled, false);
  assert.ok(env.el('boxCorroboracionSap3wm').className.includes('is-ok'));
});

test('BigQueryAPI.gs: getSap3wmReportByPo usa parámetros NAMED, caché 6h y soporta forceRefresh', () => {
  let bqQueries = 0;
  let lastReq = null;
  const cacheStore = {};
  const sb = {
    BigQuery: {
      Jobs: {
        query: (req) => {
          bqQueries++;
          lastReq = req;
          return {
            jobComplete: true,
            schema: {
              fields: [
                { name: 'company_code' }, { name: 'vendor_id' }, { name: 'todas_pos_relacionadas' },
                { name: 'total_invoice_associated_cost' }, { name: 'total_po_amount' }, { name: 'total_difference' },
                { name: 'documento_aforo' }, { name: 'monto_aforo' }, { name: 'status_aforo' }
              ]
            },
            rows: [{
              f: [
                { v: '6202' }, { v: '7000014989' }, { v: 'PO517979' },
                { v: '22068769' }, { v: '12388682' }, { v: '9680087' },
                { v: 'AF-01' }, { v: '9680087' }, { v: 'APLICADO_SAP_3WM' }
              ]
            }]
          };
        }
      }
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
        put: (k, v) => { cacheStore[k] = String(v); },
        remove: k => { delete cacheStore[k]; }
      })
    },
    Logger: { log() {} },
    Date, Math, JSON, Object, Array, Set, String, Number, Boolean, Error
  };
  vm.createContext(sb);
  vm.runInContext(bqGs, sb);

  const r1 = sb.getSap3wmReportByPo('PO517979');
  assert.strictEqual(bqQueries, 1);
  assert.strictEqual(r1.found, true);
  assert.strictEqual(r1.total_difference, 9680087);
  assert.strictEqual(r1.cached, false);
  assert.strictEqual(lastReq.parameterMode, 'NAMED');
  assert.ok(lastReq.queryParameters.some(p => p.name === 'poRegex'));

  // Segunda consulta sin forceRefresh debe salir de caché (0 queries a BQ)
  const r2 = sb.getSap3wmReportByPo('517979');
  assert.strictEqual(bqQueries, 1);
  assert.strictEqual(r2.cached, true);

  // Con forceRefresh debe consultar BigQuery en vivo
  const r3 = sb.getSap3wmReportByPo('PO517979', { forceRefresh: true });
  assert.strictEqual(bqQueries, 2);
  assert.strictEqual(r3.cached, false);
});

console.log('\n' + ok + ' pruebas OK' + (process.exitCode ? ' (hay fallas)' : ''));
