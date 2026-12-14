/**
 * El navegador ya no calcula el cruce SKU x SKU: lo pide al servidor (CruceEngine.gs) y traduce el resultado a la forma que
 * usa la interfaz (construirResultadoCruceDesdeServidor + normalizarLineasAuditoria, en JavaScript.html).
 *
 * Esta prueba compara, caso por caso, lo que mostraba el motor antiguo del navegador con lo que se muestra ahora
 * (servidor + traducción). Deben coincidir en estado y reclamo de cada línea y en los totales, salvo donde el motor del
 * navegador estaba desactualizado (códigos Nestlé/Andina), que es justamente lo que se quería corregir.
 * Sin red.
 *
 * Ejecutar: node tests/test_cruce_cliente_via_servidor.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const WEB = path.resolve(__dirname, '..', 'apps-script-webapp');
const html = fs.readFileSync(path.join(WEB, 'JavaScript.html'), 'utf8');

function extraer(nombre) {
  const ini = html.indexOf('  function ' + nombre + '(');
  assert.ok(ini >= 0, 'No se encontró ' + nombre);
  let i = html.indexOf('{', ini), nivel = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') nivel++;
    else if (html[i] === '}') { nivel--; if (nivel === 0) break; }
  }
  return html.slice(ini, i + 1);
}
const base = { console, Math, Number, String, Array, Object, RegExp, parseInt, parseFloat, isNaN, isFinite, Date, JSON, Set, Map, Logger: { log() {} } };

// Servidor
const ctxS = Object.assign({}, base);
vm.createContext(ctxS);
vm.runInContext(fs.readFileSync(path.join(WEB, 'CruceEngine.gs'), 'utf8'), ctxS, { filename: 'CruceEngine.gs' });

// Navegador: motor antiguo (solo para comparar) y la traducción nueva
const ctxC = Object.assign({}, base);
vm.createContext(ctxC);
vm.runInContext(['esProductoPesable', 'obtenerToleranciaPesable', 'esRatioDeCaja', 'inferirFactorEmpaque', 'precioEfectivoFactura',
  'buscarPorMontoEnPo', 'calcularCruce1a1EnCliente', 'estadoServidorAInterfaz', 'construirResultadoCruceDesdeServidor',
  'normalizarLineasAuditoria'].map(extraer).join('\n'), ctxC);

const clonar = (o) => JSON.parse(JSON.stringify(o));

function antes(inv, po) { // lo que mostraba la interfaz con el motor del navegador
  const r = ctxC.calcularCruce1a1EnCliente(clonar(inv), clonar(po));
  r.lineas = ctxC.normalizarLineasAuditoria(r.lineas);
  return r;
}
function ahora(inv, po) { // lo que muestra ahora: servidor + traducción
  const poSrv = Object.assign({}, clonar(po), { po_found: po.items.length > 0 });
  const recon = ctxS.ejecutarCruceSkuPorSku(clonar(inv), poSrv);
  const r = ctxC.construirResultadoCruceDesdeServidor(recon, clonar(inv), clonar(po));
  r.lineas = ctxC.normalizarLineasAuditoria(r.lineas);
  return r;
}

// ───────── Datos ─────────
const itemOc = (o) => Object.assign({ barcodes: [], supplier_sku: null, product_type: 'UNIDAD', internal_tax_lc: 0 }, o, {
  received_qty_final: o.recibido, quantity_delivered: o.recibido, quantity_ordered: o.recibido === null ? o.ordenado : o.recibido,
  unit_cost_after_discount_lc_final: o.costo, cost_unit_lc: o.costo, ordered_qty_real: o.ordenado,
  ordered_amount_after_discount: Math.round(o.ordenado * o.costo * 100) / 100, amt_delivered_lc: (o.recibido || 0) * o.costo,
  amt_ordered_lc: o.ordenado * o.costo
});
const linea = (n, cod, desc, qty, prc, monto, un) => ({ linea: n, codigo: cod, tipo_codigo: '', descripcion: desc, descripcion_adicional: '',
  cantidad_facturada: qty, unidad_medida: un || 'UN', precio_facturado: prc, monto_facturado: monto });
const fac = (items) => ({ folio: '1001', tipo_dte: '33', fecha_emision: '2026-11-01', emisor: { rut: '1-9', razon_social: 'Proveedor Prueba' }, totales: { neto: 0 }, items });
const oc = (items) => ({ po_order_id: 'PO100', warehouse_name: 'CH_36_CD_Chile', items });

// Caso real: OC 529067 + factura 2345904 (El Toco), códigos del proveedor sin homologar, match por monto
const ocToco = oc([
  itemOc({ sku_id: '18630892', product_name: 'Huevos Gallinas Libres Grandes Color 12 Unidades', recibido: 15, ordenado: 30, costo: 3154 }),
  itemOc({ sku_id: '15133220', product_name: 'Huevos Cintazul Grandes Blancos 6 Unidades', recibido: 0, ordenado: 30, costo: 1246.31 }),
  itemOc({ sku_id: '6J7X40', product_name: 'Huevos Cintazul Extra Blanco Grande 20 Unidades', recibido: 20, ordenado: 30, costo: 3927 }),
  itemOc({ sku_id: '15133032', product_name: 'Huevos Blancos Grandes Cintazul 12 Unidades', recibido: 60, ordenado: 90, costo: 2119.9 }),
  itemOc({ sku_id: '86ND0N', product_name: 'Huevos Cinta Azul Color Grande 12 Unidades', recibido: 0, ordenado: 15, costo: 2566 }),
  itemOc({ sku_id: 'F04Z87', product_name: 'Huevo Grande Color 30 Un Cintazul', recibido: 10, ordenado: 10, costo: 6380 })
]);
const facToco = fac([
  linea(1, '010306', 'GRANDE BLANCO DOCENA', 6, 31800, 190800), linea(2, '011306FTP', 'GRANDE COLOR DOC.FREE TP', 2, 47310, 94620),
  linea(3, '010307', 'GRANDE BLANCO 1/2 DOCENA', 1, 37380, 37380), linea(4, '011306', 'GRANDE COLOR DOCENA', 1, 38490, 38490),
  linea(5, '010209', 'EXTRA BLANCO PACK 20', 6, 19635, 117810), linea(6, '011312', 'GRANDE COLOR PACK 30', 2, 31900, 63800)
]);

const casos = [
  { nombre: 'Caso real OC 529067 (match por monto, recepciones parciales)', inv: facToco, po: ocToco },
  { nombre: 'Faltante físico y sobreprecio en la misma línea', inv: fac([linea(1, 'AAA', 'Galleta Soda', 10, 1200, 12000)]),
    po: oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: 8, ordenado: 10, costo: 1000 })]) },
  { nombre: 'Calce perfecto', inv: fac([linea(1, 'AAA', 'Galleta Soda', 10, 1000, 10000)]),
    po: oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: 10, ordenado: 10, costo: 1000 })]) },
  { nombre: 'Recepción vacía (bodega aún no registra): sin reclamo', inv: fac([linea(1, 'AAA', 'Galleta Soda', 10, 1000, 10000)]),
    po: oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: null, ordenado: 10, costo: 1000 })]) },
  { nombre: 'Producto facturado que no está en la OC', inv: fac([linea(1, 'ZZZ', 'Chocolate Premium', 5, 2000, 10000), linea(2, 'AAA', 'Galleta Soda', 10, 1000, 10000)]),
    po: oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: 10, ordenado: 10, costo: 1000 })]) },
  { nombre: 'Factura sin líneas en la OC (OC vacía): reclamo del 100%', inv: fac([linea(1, 'AAA', 'Galleta Soda', 10, 1000, 10000)]), po: oc([]) },
  { nombre: 'Factura en cajas, OC en unidades (factor de empaque 12)', inv: fac([linea(1, 'JUG1', 'Jugo Durazno x 12', 10, 12000, 120000)]),
    po: oc([itemOc({ sku_id: 'JUG1', supplier_sku: 'JUG1', product_name: 'Jugo Durazno 200ml', recibido: 120, ordenado: 120, costo: 1000 })]) },
  { nombre: 'Pesable dentro de la merma tolerada', inv: fac([linea(1, 'PEC', 'Pechuga de pollo kg', 10.3, 5000, 51500, 'KG')]),
    po: oc([itemOc({ sku_id: 'PEC', supplier_sku: 'PEC', product_name: 'Pechuga de pollo kg', product_type: 'PESABLE', recibido: 10, ordenado: 10.3, costo: 5000 })]) },
  { nombre: 'Precio facturado menor al de la OC (favorable)', inv: fac([linea(1, 'AAA', 'Galleta Soda', 10, 900, 9000)]),
    po: oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: 10, ordenado: 10, costo: 1000 })]) }
];

let ok = 0;
function test(nombre, fn) {
  try { fn(); ok++; console.log('  OK   ' + nombre); } catch (e) { console.error('  FAIL ' + nombre + '\n       ' + e.message); process.exitCode = 1; }
}

console.log('El resultado en pantalla no cambia respecto del motor anterior del navegador');
casos.forEach((c) => {
  test(c.nombre, () => {
    const a = antes(c.inv, c.po), b = ahora(c.inv, c.po);
    assert.strictEqual(b.lineas.length, a.lineas.length, 'cantidad de líneas');
    a.lineas.forEach((la, i) => {
      const lb = b.lineas[i];
      assert.strictEqual(lb.estado, la.estado, 'línea ' + (i + 1) + ' estado: antes ' + la.estado + ' / ahora ' + lb.estado);
      assert.ok(Math.abs(lb.monto_reclamar - la.monto_reclamar) <= 1, 'línea ' + (i + 1) + ' reclamo: antes ' + la.monto_reclamar + ' / ahora ' + lb.monto_reclamar);
      assert.ok(Math.abs(lb.cantidad_recepcionada - la.cantidad_recepcionada) < 0.01, 'línea ' + (i + 1) + ' cant. recepcionada: antes ' + la.cantidad_recepcionada + ' / ahora ' + lb.cantidad_recepcionada);
    });
    assert.ok(Math.abs(b.dif_ml - a.dif_ml) <= 100, 'Dif ML: antes ' + a.dif_ml + ' / ahora ' + b.dif_ml);
    assert.ok(Math.abs(b.total_monto_reclamar - a.total_monto_reclamar) <= 100, 'Total a reclamar: antes ' + a.total_monto_reclamar + ' / ahora ' + b.total_monto_reclamar);
    assert.ok(Math.abs(b.total_no_en_oc - a.total_no_en_oc) <= 1, 'total no en OC');
  });
});

console.log('Reglas que el motor del navegador tenía desactualizadas y ahora se cumplen');
test('un código de Nestlé (catálogo de homologación del servidor) ya no sale como "no en OC"', () => {
  // El precio facturado (5.500) es mayor al de la OC (5.000): el monto no coincide, así que el motor anterior (que no
  // conocía el código y no tiene nada más con qué emparejar) reclamaba la línea completa como "no en OC".
  const inv = fac([linea(1, '12519782', 'Nescafe Tradicion 170g', 4, 5500, 22000)]);
  const po = oc([itemOc({ sku_id: 'R6BWKG', product_name: 'Cafe Instantaneo Frasco 170 g', recibido: 4, ordenado: 4, costo: 5000 })]);
  const a = antes(inv, po);
  assert.strictEqual(a.lineas[0].estado, 'NO_EN_OC', 'el motor anterior no conocía el código');
  assert.strictEqual(a.total_no_en_oc, 22000);
  const b = ahora(inv, po);
  assert.strictEqual(b.lineas[0].estado, 'DESCALCE_PRECIO', 'ahora se identifica el producto y solo se reclama el sobreprecio');
  assert.strictEqual(b.total_no_en_oc, 0);
  assert.strictEqual(b.total_monto_reclamar, 2000); // (5.500 - 5.000) x 4
});
test('una sobrellegada se identifica como tal (antes quedaba como "REVISAR") y no genera reclamo', () => {
  const inv = fac([linea(1, 'AAA', 'Galleta Soda', 10, 1000, 10000)]);
  const po = oc([itemOc({ sku_id: 'AAA', supplier_sku: 'AAA', product_name: 'Galleta Soda', recibido: 13, ordenado: 13, costo: 1000 })]);
  const a = antes(inv, po), b = ahora(inv, po);
  assert.strictEqual(a.lineas[0].estado, 'REVISAR');
  assert.strictEqual(b.lineas[0].estado, 'SOBRE_LLEGADA');
  assert.strictEqual(a.lineas[0].monto_reclamar, 0);
  assert.strictEqual(b.lineas[0].monto_reclamar, 0);
});
test('un código de Andina (catálogo del servidor) tampoco', () => {
  const inv = fac([linea(1, '120775', 'Coca Cola 3L', 6, 3000, 18000)]);
  const po = oc([itemOc({ sku_id: '15132610', product_name: 'Bebida Cola Botella Retornable 3 Litros', recibido: 6, ordenado: 6, costo: 3000 })]);
  assert.strictEqual(ahora(inv, po).lineas[0].estado, 'CALCE_OK');
});
test('un código de barras con ceros a la izquierda se empareja por sufijo', () => {
  const inv = fac([linea(1, '7801234567890', 'Producto sin nombre parecido', 2, 1000, 2000)]);
  const po = oc([itemOc({ sku_id: 'XYZ', product_name: 'Otra descripcion distinta', barcodes: ['007801234567890'], recibido: 2, ordenado: 2, costo: 1000 })]);
  assert.strictEqual(ahora(inv, po).lineas[0].estado, 'CALCE_OK');
});

console.log('Traducción de estados y reclamos explícitos');
test('los estados del servidor se muestran con los nombres que usa la pantalla', () => {
  const t = ctxC.estadoServidorAInterfaz;
  assert.strictEqual(t('SKU_NO_EN_OC'), 'NO_EN_OC');
  assert.strictEqual(t('OC_NO_ENCONTRADA'), 'NO_EN_OC');
  assert.strictEqual(t('SOBREPRECIO'), 'DESCALCE_PRECIO');
  assert.strictEqual(t('CALCE_100_OK'), 'CALCE_OK');
  assert.strictEqual(t('CALCE_UOM_OK'), 'UOM_EMPAQUE');
  assert.strictEqual(t('FALTANTE_RECEPCION'), 'FALTANTE_RECEPCION');
});
test('un reclamo en 0 decidido por el motor no se convierte en reclamo (recepción vacía)', () => {
  // Así llega una línea del servidor: con el reclamo y su desglose informados explícitamente en 0
  const [l] = ctxC.normalizarLineasAuditoria([{ cantidad_facturada: 10, precio_facturado: 1000, cantidad_recepcionada: 0, costo_oc: 1000,
    dif_cantidad: -10, dif_precio: 0, total_facturado: 10000, total_esperado: 0, monto_reclamar: 0, monto_nc_cantidad: 0, monto_nc_precio: 0,
    estado: 'RECEPCION_VACIA' }]);
  assert.strictEqual(l.monto_reclamar, 0);
  assert.strictEqual(l.monto_nc_cantidad, 0);
});
test('una línea sin reclamo informado sigue deduciéndose (compatibilidad con otras fuentes)', () => {
  const [l] = ctxC.normalizarLineasAuditoria([{ cantidad_facturada: 10, precio_facturado: 1000, cantidad_recepcionada: 8, costo_oc: 1000,
    dif_cantidad: -2, total_facturado: 10000, total_esperado: 8000 }]);
  assert.strictEqual(l.monto_reclamar, 2000);
});

console.log('\n' + ok + ' pruebas OK');
