/**
 * Prueba de la lógica del botón "Recalcular diferencias" (ejecutarCruceWizard y funciones asociadas).
 * Extrae el bloque real de JavaScript.html y lo ejecuta con un servidor simulado en el que cada
 * respuesta se entrega a mano, para poder probar respuestas tardías, errores y el estado del botón.
 * Uso: node tests/test_recalcular_diferencias.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script-webapp', 'JavaScript.html'), 'utf8').replace(/\r\n/g, '\n');
const ini = html.indexOf('  // Cada cálculo recibe un número de secuencia');
const fin = html.indexOf('  /**\n   * Resumen simple del Paso 3');
assert.ok(ini > 0 && fin > ini, 'no se encontró el bloque del botón en JavaScript.html');
const bloque = html.slice(ini, fin);

function crearEntorno() {
  const llamadas = [];       // llamadas al servidor
  const toasts = [];
  const render = [];
  const directos = [];
  const calculos = [];       // llamadas a calcularCruceViaServidor
  const boton = { dataset: {}, textContent: '\n   Recalcular diferencias\n ', disabled: false };

  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    document: { getElementById: (id) => (id === 'btnIrACrucePaso3' ? boton : null) },
    showToast: (msg, tipo) => toasts.push({ msg, tipo }),
    google: {
      script: {
        run: {
          withSuccessHandler(ok) {
            return {
              withFailureHandler(fail) {
                return new Proxy({}, {
                  get: (_, nombre) => (...args) => llamadas.push({ nombre, args, ok, fail })
                });
              }
            };
          }
        }
      }
    }
  };
  vm.createContext(sandbox);
  const script = `
    let wizardSelectedInvoice = null;
    let wizardAssociatedPo = null;
    let wizardReconResult = null;
    let reconActiveResult = null;
    let calcularCruceViaServidor = (inv, po, ok, err) => __calculos.push({ inv, po, ok, err });
    let normalizarLineasAuditoria = (l) => l || [];
    let renderizarPaso3Completo = (r) => __render.push(r);
    ${bloque}
    aplicarResultadoReconciliacionDirecta = (r) => __directos.push(r);
    this.__api = {
      get resultados() { return [wizardReconResult, reconActiveResult]; },
      setResultados(a, b) { wizardReconResult = a; reconActiveResult = b; },
      set(inv, po) { wizardSelectedInvoice = inv; wizardAssociatedPo = po; },
      run: ejecutarCruceWizard
    };
  `;
  sandbox.__calculos = calculos;
  sandbox.__render = render;
  sandbox.__directos = directos;
  vm.runInContext(script, sandbox);
  return { api: sandbox.__api, llamadas, toasts, render, directos, calculos, boton };
}

const items = [{ codigo: 'A', cantidad_facturada: 1, precio_facturado: 100, monto_facturado: 100 }];
const poConItems = () => ({ po_order_id: 'PO1', items: [{ sku_id: 'X' }] });
const factura = (folio, conItems) => ({ folio, items: conItems ? items.slice() : [], is_consolidado: false, ax_doc_id: 'do_' + folio });

let ok = 0;
const test = (nombre, fn) => { fn(); ok++; console.log('OK  ' + nombre); };

test('sin factura seleccionada avisa y no llama al servidor', () => {
  const e = crearEntorno();
  e.api.run();
  assert.ok(e.toasts.some(t => t.tipo === 'warning' && /elige una factura/i.test(t.msg)));
  assert.strictEqual(e.llamadas.length, 0);
  assert.strictEqual(e.boton.disabled, false);
});

test('con líneas cargadas: el botón queda en "Calculando..." y se restaura al terminar', () => {
  const e = crearEntorno();
  e.api.set(factura('1', true), poConItems());
  e.api.run();
  assert.strictEqual(e.boton.disabled, true);
  assert.strictEqual(e.boton.textContent, 'Calculando...');
  assert.strictEqual(e.calculos.length, 1);
  e.calculos[0].ok({ lineas: [], dif_ml: 5 });
  assert.strictEqual(e.render.length, 1);
  assert.strictEqual(e.boton.disabled, false);
  assert.strictEqual(e.boton.textContent, 'Recalcular diferencias');
});

test('error del cálculo: se informa y el botón se restaura', () => {
  const e = crearEntorno();
  e.api.set(factura('1', true), poConItems());
  e.api.run();
  e.calculos[0].err(new Error('timeout del servidor'));
  assert.ok(e.toasts.some(t => t.tipo === 'error' && /timeout del servidor/.test(t.msg)));
  assert.strictEqual(e.boton.disabled, false);
});

test('factura sin líneas: las pide al servidor y luego calcula por el mismo camino (no el directo)', () => {
  const e = crearEntorno();
  const f = factura('2', false);
  e.api.set(f, poConItems());
  e.api.run();
  assert.strictEqual(e.llamadas.length, 1);
  assert.strictEqual(e.llamadas[0].nombre, 'apiRunInvoiceReconciliation');
  e.llamadas[0].ok({ success: true, data: { factura: { items }, po_info: { items: [{ sku_id: 'Y' }] }, reconciliacion: { lineas: [{ a: 1 }] } } });
  assert.strictEqual(f.items.length, 1, 'las líneas se asignan a la factura solicitada');
  assert.strictEqual(e.directos.length, 0, 'ya no se usa el resultado directo si hay líneas');
  assert.strictEqual(e.calculos.length, 1);
  e.calculos[0].ok({ lineas: [] });
  assert.strictEqual(e.boton.disabled, false);
});

test('consolidada sin líneas: usa apiConsolidateAndReconcilePo', () => {
  const e = crearEntorno();
  const f = factura('3', false);
  f.is_consolidado = true;
  e.api.set(f, poConItems());
  e.api.run();
  assert.strictEqual(e.llamadas[0].nombre, 'apiConsolidateAndReconcilePo');
  assert.deepStrictEqual(Array.from(e.llamadas[0].args), ['PO1']);
});

test('si el servidor no entrega líneas de la factura pero sí la conciliación, se muestra el resultado directo', () => {
  const e = crearEntorno();
  e.api.set(factura('4', false), poConItems());
  e.api.run();
  e.llamadas[0].ok({ success: true, data: { reconciliacion: { lineas: [{ a: 1 }] } } });
  assert.strictEqual(e.directos.length, 1);
  assert.strictEqual(e.calculos.length, 0);
  assert.strictEqual(e.boton.disabled, false);
});

test('error al cargar líneas: se muestra el error real, no "la factura no tiene líneas"', () => {
  const e = crearEntorno();
  e.api.set(factura('5', false), poConItems());
  e.api.run();
  e.llamadas[0].fail(new Error('Sin permisos para llamar a Axteroid'));
  assert.strictEqual(e.calculos.length, 0);
  const errores = e.toasts.filter(t => t.tipo === 'error').map(t => t.msg).join(' | ');
  assert.ok(/Sin permisos para llamar a Axteroid/.test(errores), errores);
  assert.ok(!/no tiene líneas/.test(errores));
  assert.strictEqual(e.boton.disabled, false);
});

test('respuesta con success:false: se informa el motivo del servidor', () => {
  const e = crearEntorno();
  e.api.set(factura('6', false), poConItems());
  e.api.run();
  e.llamadas[0].ok({ success: false, error: 'OC no encontrada' });
  assert.ok(e.toasts.some(t => t.tipo === 'error' && /OC no encontrada/.test(t.msg)));
  assert.strictEqual(e.boton.disabled, false);
});

test('respuesta tardía de otra factura: no le asigna líneas a la nueva factura ni pinta resultados', () => {
  const e = crearEntorno();
  const a = factura('A', false);
  const poA = poConItems();
  e.api.set(a, poA);
  e.api.run();                                  // cálculo de A queda pendiente
  const b = factura('B', true);
  const poB = poConItems();
  e.api.set(b, poB);                            // el usuario elige B antes de que responda A
  e.api.run();                                  // cálculo de B (tiene líneas)
  assert.strictEqual(e.calculos.length, 1);
  // llega tarde la respuesta de A
  e.llamadas[0].ok({ success: true, data: { factura: { items: [{ codigo: 'DE-A' }, { codigo: 'DE-A2' }] }, po_info: { items: [{ sku_id: 'PO-DE-A' }] }, reconciliacion: { lineas: [{ a: 1 }] } } });
  assert.strictEqual(b.items.length, 1, 'las líneas de A no deben pasar a B');
  assert.strictEqual(a.items.length, 0, 'la respuesta de A ya no se aplica');
  assert.strictEqual(e.directos.length, 0);
  assert.strictEqual(e.render.length, 0);
  assert.strictEqual(e.boton.disabled, true, 'sigue calculando B: el botón no se libera por la respuesta de A');
  e.calculos[0].ok({ lineas: [] });
  assert.strictEqual(e.render.length, 1);
  assert.strictEqual(e.boton.disabled, false);
});

test('si la selección se borra mientras se calcula, la respuesta tardía libera el botón', () => {
  const e = crearEntorno();
  e.api.set(factura('7', false), poConItems());
  e.api.run();
  assert.strictEqual(e.boton.disabled, true);
  e.api.set(null, null);
  e.llamadas[0].ok({ success: true, data: { factura: { items } } });
  assert.strictEqual(e.calculos.length, 0);
  assert.strictEqual(e.boton.disabled, false);
});

test('OC sin líneas: se delega la carga de líneas OC al servidor dentro del mismo cálculo', () => {
  const e = crearEntorno();
  e.api.set(factura('8', true), { po_order_id: 'PO8', items: [] });
  e.api.run();
  assert.strictEqual(e.llamadas.length, 0, 'no hace una llamada previa redundante a apiGetPurchaseOrder');
  assert.strictEqual(e.calculos.length, 1, 'invoca directamente calcularCruceViaServidor para completar la OC en servidor');
  e.calculos[0].ok({ lineas: [] });
  assert.strictEqual(e.render.length, 1);
  assert.strictEqual(e.boton.disabled, false);
});

test('al iniciar un cálculo se descarta el resultado anterior (no se puede exportar el de otra factura)', () => {
  const e = crearEntorno();
  e.api.set(factura('9', true), poConItems());
  e.api.setResultados({ folio_factura: 'VIEJA' }, { folio_factura: 'VIEJA' });
  e.api.run();
  assert.deepStrictEqual(Array.from(e.api.resultados), [null, null]);
});

console.log('\n' + ok + ' pruebas OK');
