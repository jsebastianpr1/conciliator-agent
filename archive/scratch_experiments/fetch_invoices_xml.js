const https = require('https');
const fs = require('fs');

const MASTER_TOKEN = 'REDACTED_SET_AXTEROID_TOKEN_ENV';

function fetchXml(id) {
  return new Promise((resolve, reject) => {
    https.get(`https://services.axteroid.com/rec-docs/${id}/xml`, {
      headers: {
        'Authorization': `Bearer ${MASTER_TOKEN}`,
        'x-ax-workspace': 'acc_yZvUK1Aw6y5TAVLD3Y',
        'Accept': 'application/xml'
      }
    }, res => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => resolve(b));
    }).on('error', reject);
  });
}

async function run() {
  const docs = [
    { id: 'do_AAABoUOSx4H-WPMU', folio: 97913616 }, // wait, let's get the doc ids from print_all_docs
  ];
}
