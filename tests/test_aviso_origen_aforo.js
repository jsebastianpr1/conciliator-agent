/**
 * Aviso de origen de la condición de aforo: la hoja en vivo no avisa nada; el catálogo de respaldo
 * y el proveedor sin registro generan una advertencia en el resumen del cruce.
 * Ejecutar: node tests/test_aviso_origen_aforo.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const dir = path.join(__dirname, '..', 'apps-script-webapp');

function cargar(spreadsheetApp) {
  const ctx = {
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    SpreadsheetApp: spreadsheetApp,
    console
  };
  vm.createContext(ctx);
  ['SheetsAPI.gs', 'CruceEngine.gs'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f }));
  return ctx;
}

// Hoja que no se puede abrir -> catálogo de respaldo
const sinHoja = cargar({ openById() { throw new Error('sin permiso'); } });

// Hoja en vivo con un solo proveedor
const hojaViva = cargar({
  openById: () => ({
    getSheets: () => [{
      getSheetId: () => 805283264,
      getName: () => 'Aforos',
      getParent: () => ({ getId: () => 'x' }),
      getDataRange: () => ({
        getValues: () => [
          ['Proveedor', 'RUT', 'Condicion aforo'],
          ['Proveedor Vivo SA', '76123456-7', 'AFORADO NORMAL']
        ]
      })
    }]
  })
});

let n = 0;
const t = (nombre, fn) => { fn(); n++; console.log('  OK  ', nombre); };

t('RUT de la hoja en vivo -> HOJA_EN_VIVO y sin aviso', () => {
  const r = hojaViva.obtenerCondicionAforoProveedor('76.123.456-7');
  assert.strictEqual(r.origen_aforo, 'HOJA_EN_VIVO');
  assert.strictEqual(hojaViva.generarAvisoOrigenAforo(r.origen_aforo), '');
});

t('hoja inaccesible + proveedor del catálogo (Nestlé) -> CATALOGO_RESPALDO con aviso', () => {
  const r = sinHoja.obtenerCondicionAforoProveedor('90703000-8');
  assert.strictEqual(r.origen_aforo, 'CATALOGO_RESPALDO');
  assert.ok(/catálogo de respaldo/.test(sinHoja.generarAvisoOrigenAforo(r.origen_aforo)));
});

t('hoja en vivo sin el RUT pero presente en el catálogo -> CATALOGO_RESPALDO', () => {
  const r = hojaViva.obtenerCondicionAforoProveedor('90703000-8');
  assert.strictEqual(r.origen_aforo, 'CATALOGO_RESPALDO');
});

t('RUT desconocido en todas partes -> SIN_REGISTRO con aviso', () => {
  const r = hojaViva.obtenerCondicionAforoProveedor('11111111-1');
  assert.strictEqual(r.origen_aforo, 'SIN_REGISTRO');
  assert.ok(/AFORADO NORMAL/.test(hojaViva.generarAvisoOrigenAforo(r.origen_aforo)));
});

t('el resumen del cruce trae origen_aforo y aviso_aforo', () => {
  const inv = {
    emisor: { rut: '90703000-8' },
    items: [{ codigo: 'A1', descripcion: 'Producto', cantidad: 1, precio_unitario: 100, monto: 100 }]
  };
  const po = { po_found: true, supplier_tax_id: '90703000-8', items: [{ sku: 'A1', description: 'Producto', quantity_ordered: 1, quantity_received: 1, unit_cost: 100 }] };
  const r = sinHoja.ejecutarCruceSkuPorSku(inv, po);
  assert.strictEqual(r.resumen.origen_aforo, 'CATALOGO_RESPALDO');
  assert.ok(r.resumen.aviso_aforo.length > 0);
  const v = hojaViva.ejecutarCruceSkuPorSku({ emisor: { rut: '76123456-7' }, items: inv.items }, Object.assign({}, po, { supplier_tax_id: '76123456-7' }));
  assert.strictEqual(v.resumen.aviso_aforo, '');
});

console.log('\n' + n + ' pruebas OK');
