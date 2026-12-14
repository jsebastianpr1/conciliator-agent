/**
 * Automated Verification and Clasp Deployment Helper
 * Part of the axteroid-matching-webapp skill.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '../../../../');
const APPS_SCRIPT_DIR = path.join(PROJECT_ROOT, 'apps-script-webapp');

console.log('=== [Skill: axteroid-matching-webapp] Validating Codebase ===\n');

let hasErrors = false;

// 1. Validate all .gs files (syntax + secret hygiene)
const requiredGs = [
  'AutonomousAgents.gs',
  'AxteroidAPI.gs',
  'BigQueryAPI.gs',
  'Codigo.gs',
  'CruceEngine.gs',
  'GenerarSlides.gs',
  'SheetsAPI.gs',
  'XmlParser.gs'
];
const actualGs = fs.readdirSync(APPS_SCRIPT_DIR).filter(f => f.endsWith('.gs')).sort();
const gsFiles = Array.from(new Set(requiredGs.concat(actualGs)));

gsFiles.forEach(file => {
  const filePath = path.join(APPS_SCRIPT_DIR, file);
  if (!fs.existsSync(filePath)) {
    console.error(`❌ Missing file: ${file}`);
    hasErrors = true;
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  if (/eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(content)) {
    console.error(`❌ [Security Error] Hardcoded JWT token detected in ${file}`);
    hasErrors = true;
  }
  try {
    new Function(content);
    console.log(`✅ [GS Syntax OK] ${file} (${(content.length / 1024).toFixed(1)} KB)`);
  } catch (err) {
    console.error(`❌ [GS Syntax Error] in ${file}:`, err.message);
    hasErrors = true;
  }
});

// 2. Validate HTML templates and inline <script> syntax
const requiredHtml = [
  'Index.html',
  'Estilos.html',
  'JavaScript.html',
  'JsBarraTareas.html',
  'ModalSettings.html',
  'ModalDetalleCalculo.html',
  'ModalPlanillaProveedor.html',
  'ModalAgentsDashboard.html',
  'ModalLotePos.html'
];

requiredHtml.forEach(file => {
  const filePath = path.join(APPS_SCRIPT_DIR, file);
  if (!fs.existsSync(filePath)) {
    console.error(`❌ Missing HTML template: ${file}`);
    hasErrors = true;
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const size = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);

  if (/eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(content)) {
    console.error(`❌ [Security Error] Hardcoded JWT token detected in ${file}`);
    hasErrors = true;
  }

  if (file === 'Index.html' && /Paso 3/.test(content)) {
    console.error('❌ [Invariant Error] Literal text "Paso 3" found in Index.html');
    hasErrors = true;
  }

  if (file === 'JavaScript.html' || file === 'JsBarraTareas.html') {
    const jsCode = content.replace(/^\s*<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '');
    try {
      new vm.Script(jsCode, { filename: file });
      console.log(`✅ [Template + JS OK] ${file} (${size} KB)`);
    } catch (err) {
      console.error(`❌ [JS Syntax Error] in ${file}:`, err.message);
      hasErrors = true;
    }
  } else {
    console.log(`✅ [Template OK] ${file} (${size} KB)`);
  }
});

if (hasErrors) {
  console.error('\n❌ Verification failed. Resolve errors before deploying.');
  process.exit(1);
}

// 3. Run unit test suite unless --skip-tests
if (!process.argv.includes('--skip-tests')) {
  console.log('\n🧪 Running unit test suite (npm run test:nc)...');
  try {
    execSync('npm run test:nc', { cwd: PROJECT_ROOT, stdio: 'inherit' });
  } catch (testErr) {
    console.error('\n❌ Unit tests failed. Deployment blocked.');
    process.exit(1);
  }
}

console.log(`\n✅ All ${gsFiles.length} .gs files, ${requiredHtml.length} HTML templates, security checks, and unit tests verified cleanly.`);

// 4. Optional Clasp Push
const shouldPush = process.argv.includes('--push');
if (shouldPush) {
  console.log('\n🚀 Executing clasp push to Google Apps Script...');
  try {
    const output = execSync('npx clasp push', { cwd: PROJECT_ROOT, encoding: 'utf8' });
    console.log(output);
    console.log('✅ Clasp push completed successfully!');
  } catch (pushErr) {
    console.error('❌ Error executing clasp push:', pushErr.message);
    process.exit(1);
  }
} else {
  console.log('\n💡 Tip: Run `node validate_and_deploy.js --push` or `npm run push` to push directly to Google Apps Script.');
}
