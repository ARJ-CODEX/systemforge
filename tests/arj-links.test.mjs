import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const URLS = [
  'https://github.com/ARJ-CODEX',
  'https://arj-apps.pages.dev',
  'https://arj-donate.pages.dev',
];

test('A.R.J links are menu-only: one drawer-footer set, no footer bar', () => {
  const html = read('index.html');
  assert.equal((html.match(/class="arj-links"/g) || []).length, 1,
    'exactly one A.R.J icon set (menu-only)');
  for (const url of URLS) {
    assert.equal(html.split(`href="${url}"`).length - 1, 1, url);
  }
  assert.equal((html.match(/src="arj-home\.webp"/g) || []).length, 1);
  assert.equal((html.match(/src="arj-donate\.webp"/g) || []).length, 1);
  assert.doesNotMatch(html, /arj-footer/, 'no footer bar in any state');
  assert.equal((html.match(/<p class="arj-copy">© A\.R\.J<\/p>/g) || []).length, 1);
  assert.doesNotMatch(html, /©\s*\d{4}/, 'no year');
  assert.match(html, /class="drawer-foot"[\s\S]*class="arj-links"[\s\S]*<p class="arj-copy">© A\.R\.J<\/p>/,
    'copy line under the menu set');
});

test('A.R.J link assets exist, are packaged, CSS keeps 46px icons, strip reclaimed', () => {
  for (const asset of ['arj-home.webp', 'arj-donate.webp']) {
    assert.ok(fs.statSync(path.join(root, asset)).size > 0, asset);
  }
  const pkg = JSON.parse(read('package.json'));
  for (const asset of ['arj-home.webp', 'arj-donate.webp']) {
    assert.ok(pkg.build.files.includes(asset), asset);
  }
  const css = read('style.css');
  assert.match(css, /\.arj-links a\{width:46px;height:46px;/);
  assert.doesNotMatch(css, /arj-footer/, 'footer bar removed in all states');
  assert.doesNotMatch(css, /main\{padding-bottom:128px\}/);
  assert.match(css, /body\{display:flex;flex-direction:column;height:100vh;overflow:hidden\}/);
  assert.match(css, /#app\{flex:1 1 auto;min-height:0;height:auto\}/,
    '#app takes full height, old strip reclaimed');
  assert.match(css, /#content\{flex:1 1 auto;min-height:0;overflow-y:auto\}/);
  assert.match(css, /#nav\{flex:1 1 auto;min-height:0;overflow-y:auto;/);
  assert.match(css, /\.drawer-foot\{flex:0 0 auto\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.arj-links a\{transition:none\}\}/);
});

test('only the three A.R.J URLs may open externally', () => {
  const main = read('main.js');
  assert.match(main, /setWindowOpenHandler\(\(\{ url \}\) => \{/);
  for (const url of URLS) assert.ok(main.includes(`'${url}'`), url);
  assert.match(main, /shell\.openExternal\(url\)/);
  assert.match(main, /return \{ action: 'deny' \};/);
});

test('toast/modal/back-dialog use reclaimed space, clear of sidebar icons on desktop', () => {
  const css = read('style.css');
  assert.match(css, /#toast,\.toast\{bottom:26px\}/);
  assert.match(css, /\.modal-back\{padding-bottom:20px\}/);
  assert.match(css, /\.modal\{max-height:calc\(100vh - 40px\)\}/);
  assert.match(css, /\[role="alertdialog"\]\{padding-bottom:20px!important\}/);
  assert.match(css, /\[role="alertdialog"\]>div\{max-height:calc\(100vh - 40px\)!important\}/);
  /* Desktop (>900px): sidebar always open, its set is the one set;
     toast/modal/back-dialog stay right of the 248px sidebar. */
  assert.match(css, /#toast,\.toast\{left:calc\(50% \+ 124px\);bottom:26px;max-width:min\(88vw,calc\(100vw - 280px\)\)\}/);
  assert.match(css, /\.modal-back\{padding:20px 20px 20px 268px\}/);
  assert.match(css, /\[role="alertdialog"\]\{padding:20px 20px 20px 268px!important\}/);
});
