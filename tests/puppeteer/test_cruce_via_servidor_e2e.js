/**
 * E2E del flujo actual (pasos 2 y 3 fusionados): al elegir una factura, el cruce SKU x SKU lo calcula el SERVIDOR
 * (apiReconcileUploadedData -> CruceEngine.gs) y la pantalla muestra sus líneas.
 * El servidor de prueba (test_server.js + mock_data.js) usa el CruceEngine.gs real.
 *
 * Ejecutar: node tests/puppeteer/test_cruce_via_servidor_e2e.js
 */
const puppeteer = require('puppeteer-core');
const { createServer } = require('./test_server.js');

const PORT = 3071;
const BASE_URL = `http://localhost:${PORT}`;
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(PORT, resolve));
  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });

  const llamadasRpc = [];
  const erroresPagina = [];
  page.on('pageerror', (e) => erroresPagina.push(e.message));
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gas_rpc')) {
      try { llamadasRpc.push(JSON.parse(req.postData()).method); } catch (e) { /* ignorar */ }
    }
  });

  let fallo = null;
  try {
    await page.goto(BASE_URL, { waitUntil: 'networkidle0' });
    await page.focus('#txtBuscarFactura');
    await page.type('#txtBuscarFactura', 'PO519527');
    await page.click('#btnEjecutarBusquedaFacturas');
    await sleep(800);

    // Elige la primera factura de la lista (misma función que usa cada fila de la tabla del Paso 1)
    const hayFilas = await page.evaluate(() => document.querySelectorAll('#tbodyFacturasPaso1 tr').length);
    console.log('Filas de facturas en el Paso 1:', hayFilas);
    await page.evaluate(() => seleccionarFacturaPorIndice(0));

    // Espera a que aparezcan las líneas del cruce (o un aviso de error)
    let filas = 0;
    for (let i = 0; i < 40 && filas === 0; i++) {
      await sleep(250);
      filas = await page.evaluate(() => document.querySelectorAll('#tbodyDetalleConciliacion1a1 tr').length);
    }

    const resultado = await page.evaluate(() => {
      const filasTabla = Array.from(document.querySelectorAll('#tbodyDetalleConciliacion1a1 tr')).map((tr) => tr.innerText.replace(/\s+/g, ' ').trim().slice(0, 140));
      const toast = document.getElementById('floatingToast');
      return {
        filas: filasTabla,
        difMl: (document.getElementById('kpiDifMlPaso3') || {}).textContent,
        toast: toast ? toast.textContent : null
      };
    });

    console.log('Llamadas al servidor:', llamadasRpc.join(', '));
    console.log('Líneas en pantalla:', resultado.filas.length, '| Dif ML:', resultado.difMl, '| aviso:', resultado.toast);
    resultado.filas.slice(0, 4).forEach((f) => console.log('   ', f));

    if (!llamadasRpc.includes('apiReconcileUploadedData')) throw new Error('El cruce no se pidió al servidor (apiReconcileUploadedData)');
    if (resultado.toast && /No se pudo calcular el cruce/.test(resultado.toast)) throw new Error('El servidor no pudo calcular el cruce: ' + resultado.toast);
    if (resultado.filas.length === 0) throw new Error('La pantalla no muestra líneas del cruce');
    if (erroresPagina.length) throw new Error('Errores de JavaScript en la página: ' + erroresPagina.join(' | '));
    console.log('\n✅ El cruce se calcula en el servidor y la pantalla muestra ' + resultado.filas.length + ' líneas sin errores de JavaScript');
  } catch (e) {
    fallo = e;
    console.error('\n❌ ' + e.message);
  } finally {
    await browser.close();
    server.close();
  }
  process.exit(fallo ? 1 : 0);
})();
