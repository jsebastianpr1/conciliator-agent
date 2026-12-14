const https = require('https');

const MASTER_TOKEN = 'REDACTED_SET_AXTEROID_TOKEN_ENV';

function searchDocs(ref) {
  return new Promise((resolve, reject) => {
    https.get(`https://services.axteroid.com/rec-docs?order_reference=${encodeURIComponent(ref)}`, {
      headers: {
        'Authorization': `Bearer ${MASTER_TOKEN}`,
        'x-ax-workspace': 'acc_yZvUK1Aw6y5TAVLD3Y',
        'Accept': 'application/json'
      }
    }, res => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => resolve(JSON.parse(b)));
    }).on('error', reject);
  });
}

async function run() {
  const res = await searchDocs('PO526132');
  console.log(`Found ${res.results.length} docs:`);
  res.results.forEach((d, idx) => {
    console.log(`\n--- Doc #${idx+1} ---`);
    console.log(`Folio: ${d.serial || d.number} | Type: ${d.type} | Date: ${d.date}`);
    console.log(`Neto: ${d.amount_net} | IVA: ${d.amount_tax} | Total: ${d.amount_total}`);
    console.log('Taxes:', JSON.stringify(d.taxes));
    console.log('References:', JSON.stringify(d.references));
  });
}

run();
