#!/usr/bin/env node
/**
 * Deploy-time compression of the JP/EN script files, so they fit GitHub Pages' 1 GB site limit.
 * Runs in GitHub Actions; the committed files stay plain JSON (git already stores them compressed,
 * and plain files diff well when a script is re-imported).
 *
 * Every site/scripts/<id>/*.json (meta.json and the scene chunks) is replaced by a gzip-compressed
 * <name>.json.gz. scripts/index.json stays plain because it is loaded with the page. The reader
 * fetches the .gz file and decompresses it with the browser's built-in DecompressionStream, so the
 * bytes downloaded are the same as before (Pages already gzips .json responses on the fly).
 *
 * Usage: node scripts/compress-scripts.mjs [--site-dir site]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--site-dir');
const siteDir = path.resolve(dirIdx >= 0 && args[dirIdx + 1] ? args[dirIdx + 1] : 'site');
const root = path.join(siteDir, 'scripts');

let files = 0;
let before = 0;
let after = 0;
for (const id of fs.readdirSync(root)) {
  const dir = path.join(root, id);
  if (!fs.statSync(dir).isDirectory()) continue;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const src = path.join(dir, name);
    const raw = fs.readFileSync(src);
    const gz = zlib.gzipSync(raw, { level: 9 });
    fs.writeFileSync(`${src}.gz`, gz);
    fs.unlinkSync(src);
    files += 1;
    before += raw.length;
    after += gz.length;
  }
}
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
console.log(`Compressed ${files} script files: ${mb(before)} -> ${mb(after)}`);
