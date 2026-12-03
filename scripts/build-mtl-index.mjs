#!/usr/bin/env node
/**
 * Builds a compact `data/mtl-index.json` directly from VNDB's official daily
 * public database dump (`https://dl.vndb.org/dump/vndb-db-latest.tar.zst`).
 *
 * Zero npm dependencies. Requires `curl`, `tar`, and `zstd` on PATH
 * (all preinstalled on GitHub Actions ubuntu-latest, or pass `--dump-dir <dir>`
 * if you already extracted the dump locally).
 *
 * Usage:
 *   node scripts/build-mtl-index.mjs
 *   node scripts/build-mtl-index.mjs --dump-dir ./extracted-dump --out ./data/mtl-index.json
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const DUMP_URL = 'https://dl.vndb.org/dump/vndb-db-latest.tar.zst';

function parseArgs(argv) {
  const args = { dumpDir: null, out: 'data/mtl-index.json' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dump-dir' && argv[i + 1]) args.dumpDir = argv[++i];
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  return args;
}

async function readTsv(filePath, onRow) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line) continue;
    onRow(line.split('\t'));
  }
}

function readHeaderColumns(dumpDir, tableName) {
  const headerPath = path.join(dumpDir, 'db', `${tableName}.header`);
  if (!fs.existsSync(headerPath)) {
    throw new Error(`Missing header file: ${headerPath}`);
  }
  return fs.readFileSync(headerPath, 'utf8').trim().split('\t');
}

function downloadAndExtractNeededTables(workDir) {
  const archivePath = path.join(workDir, 'vndb-db-latest.tar.zst');
  console.log(`Downloading ${DUMP_URL} ...`);
  execFileSync('curl', ['-fsSL', '-o', archivePath, DUMP_URL], { stdio: 'inherit' });

  const needed = [
    'db/releases_titles',
    'db/releases_titles.header',
    'db/releases_vn',
    'db/releases_vn.header',
    'db/releases',
    'db/releases.header',
  ];

  console.log('Extracting only release tables from dump...');
  execFileSync('tar', ['--use-compress-program=zstd', '-xf', archivePath, '-C', workDir, ...needed], {
    stdio: 'inherit',
  });
}

function toIntDate(val) {
  if (!val || val === '\\N') return 0;
  // Dump stores dates as YYYY-MM-DD or YYYYMMDD or TBA
  const digits = val.replace(/-/g, '');
  if (!/^\d{8}$/.test(digits)) return 0;
  const n = Number(digits);
  return n >= 99999999 ? 0 : n;
}

async function main() {
  const args = parseArgs(process.argv);
  let workDir = args.dumpDir;
  let cleanup = false;

  if (!workDir) {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vndb-mtl-'));
    cleanup = true;
    downloadAndExtractNeededTables(workDir);
  }

  try {
    // 1. Read db/releases_titles -> find all (rid, lang) where mtl === 't'
    const rtCols = readHeaderColumns(workDir, 'releases_titles');
    const rtIdIdx = rtCols.indexOf('id');
    const rtLangIdx = rtCols.indexOf('lang');
    const rtMtlIdx = rtCols.indexOf('mtl');

    /** @type {Map<string, Set<string>>} rid -> Set<lang> */
    const mtlReleaseLangs = new Map();
    await readTsv(path.join(workDir, 'db', 'releases_titles'), (cols) => {
      if (cols[rtMtlIdx] !== 't') return;
      const rid = cols[rtIdIdx];
      const lang = cols[rtLangIdx];
      if (!rid || !lang) return;
      let set = mtlReleaseLangs.get(rid);
      if (!set) {
        set = new Set();
        mtlReleaseLangs.set(rid, set);
      }
      set.add(lang);
    });
    console.log(`Found ${mtlReleaseLangs.size.toLocaleString()} releases with at least one MTL language.`);

    // 2. Read db/releases -> metadata for MTL releases only
    const rCols = readHeaderColumns(workDir, 'releases');
    const rIdIdx = rCols.indexOf('id');
    const rPatchIdx = rCols.indexOf('patch');
    const rOfficialIdx = rCols.indexOf('official');
    const rReleasedIdx = rCols.indexOf('released');

    /** @type {Map<string, { patch: boolean, official: boolean, released: number }>} */
    const releaseMeta = new Map();
    await readTsv(path.join(workDir, 'db', 'releases'), (cols) => {
      const rid = cols[rIdIdx];
      if (!mtlReleaseLangs.has(rid)) return;
      releaseMeta.set(rid, {
        patch: cols[rPatchIdx] === 't',
        official: cols[rOfficialIdx] === 't',
        released: toIntDate(cols[rReleasedIdx]),
      });
    });

    // 3. Read db/releases_vn -> aggregate into byLang[lang][vid]
    const rvCols = readHeaderColumns(workDir, 'releases_vn');
    const rvIdIdx = rvCols.indexOf('id');
    const rvVidIdx = rvCols.indexOf('vid');
    const rvRtypeIdx = rvCols.indexOf('rtype');

    const byLang = {};
    await readTsv(path.join(workDir, 'db', 'releases_vn'), (cols) => {
      const rid = cols[rvIdIdx];
      const langs = mtlReleaseLangs.get(rid);
      if (!langs) return;

      const vid = cols[rvVidIdx];
      const isComplete = cols[rvRtypeIdx] === 'complete';
      const meta = releaseMeta.get(rid) || { patch: false, official: false, released: 0 };

      for (const lang of langs) {
        if (!byLang[lang]) byLang[lang] = {};
        let entry = byLang[lang][vid];
        if (!entry) {
          entry = { p: 0, f: 0, o: 0, u: 0, c: 0, d: 0, r: [] };
          byLang[lang][vid] = entry;
        }
        if (meta.patch) entry.p = 1;
        else entry.f = 1;
        if (meta.official) entry.o = 1;
        else entry.u = 1;
        if (isComplete) entry.c = 1;
        if (meta.released > entry.d) entry.d = meta.released;
        if (!entry.r.includes(rid) && entry.r.length < 8) entry.r.push(rid);
      }
    });

    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const payload = {
      updatedAt: new Date().toISOString(),
      source: 'vndb-db-latest.tar.zst',
      byLang,
    };
    fs.writeFileSync(outPath, JSON.stringify(payload));

    const langCounts = Object.entries(byLang)
      .map(([l, m]) => `${l}:${Object.keys(m).length}`)
      .sort()
      .join(', ');
    console.log(`Wrote ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
    console.log(`Languages: ${langCounts}`);
  } finally {
    if (cleanup) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
