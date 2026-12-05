const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

const tokenSection = app.slice(app.indexOf('function tokenFor'), app.indexOf('function createPosition'));
assert.ok(tokenSection.includes('token.appendChild(name)'), 'field tokens must keep the player name');
assert.ok(!tokenSection.includes('player.speed') && !tokenSection.includes('player.technique'), 'field tokens must not expose individual ratings');
assert.ok(app.includes('pendingTap') && app.includes('suppressNextClick'), 'two-tap and drag interactions must suppress the accidental follow-up click');
assert.ok(css.includes('touch-action: none') && css.includes('.dragging-player .drop-target'), 'touch drag targets must remain explicit and highlighted');
assert.ok(html.includes('id="printLayout"'), 'the minimalist print layout container is required');
assert.ok(app.includes('function renderPrintLayout') && app.includes('function printChanges'), 'print output must include periods, blocks, benches and changes');
assert.ok(css.includes('@page { size: letter landscape') && css.includes('.print-period-grid'), 'print output must use the compact landscape layout');
assert.ok(sw.includes('soccer7-v2.2.0'), 'the offline cache must be refreshed for version 2.2');

console.log('OK — interface tactile, noms seuls et impression minimaliste v2.2 vérifiés.');
