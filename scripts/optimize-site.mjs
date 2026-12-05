#!/usr/bin/env node
/**
 * Deploy-time optimisation of site/ for slow (2G) connections. Runs in GitHub Actions
 * after the data build; the committed source files stay readable and unminified.
 *
 *  1. Minifies app.js and style.css with esbuild (skipped with a warning if unavailable).
 *  2. Inlines the CSS into index.html, saving a render-blocking round trip.
 *  3. Adds a content hash to app.js (?v=...) so browsers never mix old and new files.
 *  4. Stamps sw.js with a build version and its precache list.
 *
 * Usage: node scripts/optimize-site.mjs [--site-dir site]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ESBUILD = 'esbuild@0.25.12';

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--site-dir');
const siteDir = path.resolve(dirIdx >= 0 && args[dirIdx + 1] ? args[dirIdx + 1] : 'site');

const file = (name) => path.join(siteDir, name);
const read = (name) => fs.readFileSync(file(name), 'utf8');
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 10);
const kb = (text) => `${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`;

function minify(name, loader) {
  const src = read(name);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vndb-min-'));
  const out = path.join(tmp, name);
  try {
    execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['--yes', ESBUILD, file(name), '--minify', `--loader:.${loader}=${loader}`, '--target=es2019', `--outfile=${out}`, '--log-level=warning'],
      { stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' }
    );
    const min = fs.readFileSync(out, 'utf8');
    console.log(`  ${name}: ${kb(src)} -> ${kb(min)}`);
    return min;
  } catch (err) {
    console.warn(`  ${name}: minification skipped (${err.message.split('\n')[0]})`);
    return src;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log('Optimising site for slow connections…');
const js = minify('app.js', 'js');
const css = minify('style.css', 'css');
fs.writeFileSync(file('app.js'), js);
fs.writeFileSync(file('style.css'), css);

const jsVer = hash(js);
let html = read('index.html');
const cssLink = /<link rel="stylesheet" href="style\.css"\s*\/?>/;
const jsTag = /<script src="app\.js"><\/script>/;
if (!cssLink.test(html) || !jsTag.test(html)) {
  console.error('index.html no longer contains the expected style.css / app.js tags; aborting.');
  process.exit(1);
}
html = html.replace(cssLink, () => `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
html = html.replace(jsTag, () => `<script src="app.js?v=${jsVer}"></script>`);
fs.writeFileSync(file('index.html'), html);
console.log(`  index.html: inlined CSS, app.js?v=${jsVer} (${kb(html)})`);

const version = hash(html + js);
const precache = ['./', `app.js?v=${jsVer}`, 'avatar-84.webp', 'favicon-48.png'];
let sw = read('sw.js');
const verRe = /const VERSION = '[^']*';/;
const preRe = /const PRECACHE = \[[^\]]*\];/;
if (!verRe.test(sw) || !preRe.test(sw)) {
  console.error('sw.js no longer contains the VERSION / PRECACHE lines; aborting.');
  process.exit(1);
}
sw = sw.replace(verRe, `const VERSION = '${version}';`).replace(preRe, `const PRECACHE = ${JSON.stringify(precache)};`);
fs.writeFileSync(file('sw.js'), sw);
console.log(`  sw.js: version ${version}`);
