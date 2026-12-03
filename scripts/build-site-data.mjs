#!/usr/bin/env node
/**
 * Builds the static website catalog (`site/data/catalog.json`) and userscript
 * index (`site/data/mtl-index.json`) directly from VNDB's official daily
 * database dump (`https://dl.vndb.org/dump/vndb-db-latest.tar.zst`).
 *
 * Zero npm dependencies. Requires `curl`, `tar`, and `zstd` on PATH
 * (all preinstalled on GitHub Actions ubuntu-latest, or pass `--dump-dir <dir>`
 * if you already extracted the dump locally).
 *
 * Usage:
 *   node scripts/build-site-data.mjs
 *   node scripts/build-site-data.mjs --dump-dir ./extracted --out-dir ./site/data
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const DUMP_URL = 'https://dl.vndb.org/dump/vndb-db-latest.tar.zst';

function parseArgs(argv) {
  const args = { dumpDir: null, outDir: 'site/data', overrides: 'overrides/models.json' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dump-dir' && argv[i + 1]) args.dumpDir = argv[++i];
    else if (argv[i] === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (argv[i] === '--overrides' && argv[i + 1]) args.overrides = argv[++i];
  }
  return args;
}

function loadOverrides(overridesPath) {
  const empty = { releases: {}, vns: {} };
  if (!overridesPath || !fs.existsSync(overridesPath)) return empty;
  try {
    const raw = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
    return {
      releases: raw && typeof raw.releases === 'object' && raw.releases ? raw.releases : {},
      vns: raw && typeof raw.vns === 'object' && raw.vns ? raw.vns : {},
    };
  } catch (err) {
    console.warn(`Warning: failed to parse overrides file ${overridesPath}:`, err.message);
    return empty;
  }
}

function cleanModelName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

function modelFamily(modelName) {
  const m = String(modelName || '').toLowerCase();
  if (/claude|opus|sonnet|haiku/.test(m)) return 'Claude';
  if (/\bgpt\b|chatgpt|\bsol\b|\bastra\b|\bo[134](?:\b|-)/.test(m)) return 'GPT / OpenAI';
  if (/gemini/.test(m)) return 'Gemini';
  if (/deepseek/.test(m)) return 'DeepSeek';
  if (/grok/.test(m)) return 'Grok';
  if (/\bglm\b/.test(m)) return 'GLM';
  if (/qwen/.test(m)) return 'Qwen';
  if (/gemma/.test(m)) return 'Gemma';
  if (/llama/.test(m)) return 'Llama';
  if (/mistral|mixtral/.test(m)) return 'Mistral';
  if (/kimi|moonshot/.test(m)) return 'Kimi';
  if (/minimax/.test(m)) return 'MiniMax';
  if (/sakura/.test(m)) return 'SakuraLLM';
  if (/deepl/.test(m)) return 'DeepL';
  if (/sugoi/.test(m)) return 'Sugoi';
  if (/google translate|google mtl|\bgtl\b/.test(m)) return 'Google Translate';
  if (/papago|yandex|bing|baidu|systran|nllb|mtl engine|translation engine/.test(m)) return 'Other MT';
  return 'Other';
}

/**
 * Extracts normalized AI / MT model names from VNDB release notes.
 * Strips URLs and BBCode tags first to avoid false positives.
 */
function extractModelsFromNotes(rawNotes) {
  if (!rawNotes) return [];
  const text = rawNotes
    .replace(/\[url=[^\]]*\]/gi, ' ')
    .replace(/\[\/?url\]/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [];

  const found = new Set();

  // Helper to collect regex matches with a normalizer
  const matchAll = (re, fmt) => {
    for (const m of text.matchAll(re)) {
      const val = cleanModelName(fmt(m));
      if (val) found.add(val);
    }
  };

  // --- Claude (Opus / Sonnet / Haiku / Claude X.Y) ---
  let hasSpecificClaude = false;
  matchAll(
    /\b(?:claude[\s-]*)?(opus|sonnet|haiku)[\s-]*(\d+(?:\.\d+)?)\b/gi,
    (m) => {
      hasSpecificClaude = true;
      const tier = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      return `Claude ${tier} ${m[2]}`;
    }
  );
  matchAll(
    /\bclaude[\s-]*(\d+(?:\.\d+)?)(?:[\s-]*(opus|sonnet|haiku))?\b/gi,
    (m) => {
      hasSpecificClaude = true;
      if (m[2]) {
        const tier = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
        return `Claude ${tier} ${m[1]}`;
      }
      return `Claude ${m[1]}`;
    }
  );
  if (!hasSpecificClaude && /\bclaude\b/i.test(text)) {
    found.add('Claude');
  }

  // --- GPT / OpenAI (GPT-4o, GPT-5, GPT-6 Astra, GPT Sol 6.2, Sol 6.2, Astra 6.2, o1/o3/o4, ChatGPT) ---
  let hasSpecificGpt = false;
  matchAll(
    /\bgpt[\s-]*(sol|astra)[\s-]*(\d+(?:\.\d+)?)\b/gi,
    (m) => {
      hasSpecificGpt = true;
      const sub = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      return `GPT ${sub} ${m[2]}`;
    }
  );
  matchAll(
    /\bgpt[\s-]*(\d+(?:\.\d+)?[a-z]?)(?:[\s-]*(mini|nano|turbo|pro|astra|sol))?\b/gi,
    (m) => {
      hasSpecificGpt = true;
      const ver = m[1].toLowerCase();
      if (m[2]) {
        const suf = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
        return `GPT-${ver} ${suf}`;
      }
      return `GPT-${ver}`;
    }
  );
  // Standalone "Sol 6.2" or "Astra 6.2" (common in 2026 VNDB notes)
  matchAll(/\b(sol|astra)[\s-]+(\d+\.\d+)\b/gi, (m) => {
    hasSpecificGpt = true;
    const sub = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return `GPT ${sub} ${m[2]}`;
  });
  matchAll(/\bopenai[\s-]*(o[134](?:-mini|-pro)?)\b/gi, (m) => {
    hasSpecificGpt = true;
    return `OpenAI ${m[1].toLowerCase()}`;
  });
  if (!hasSpecificGpt && /\b(?:chatgpt|gpt)\b/i.test(text)) {
    found.add('ChatGPT / GPT');
  }

  // --- Gemini (Gemini 4 Neon, Gemini Carbon, Gemini 2.5 Pro/Flash, etc.) ---
  let hasSpecificGemini = false;
  matchAll(
    /\bgemini[\s-]+(\d+(?:\.\d+)?)[\s-]*(pro|flash|ultra|neon|carbon|lite)?\b/gi,
    (m) => {
      hasSpecificGemini = true;
      if (m[2]) {
        const suf = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
        return `Gemini ${m[1]} ${suf}`;
      }
      return `Gemini ${m[1]}`;
    }
  );
  matchAll(/\bgemini[\s-]+(neon|carbon|pro|flash|ultra)\b/gi, (m) => {
    hasSpecificGemini = true;
    const suf = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return `Gemini ${suf}`;
  });
  if (!hasSpecificGemini && /\bgemini\b/i.test(text)) {
    found.add('Gemini');
  }

  // --- DeepSeek ---
  let hasSpecificDs = false;
  matchAll(/\bdeepseek[\s-]*(?:v[\s-]*)?(\d+(?:\.\d+)?|r\d+(?:\.\d+)?)\b/gi, (m) => {
    hasSpecificDs = true;
    const v = m[1].toUpperCase();
    return /^R/.test(v) ? `DeepSeek ${v}` : `DeepSeek ${v}`;
  });
  if (!hasSpecificDs && /\bdeepseek\b/i.test(text)) {
    found.add('DeepSeek');
  }

  // --- Grok ---
  let hasSpecificGrok = false;
  matchAll(/\bgrok[\s-]*(\d+(?:\.\d+)?)\b/gi, (m) => {
    hasSpecificGrok = true;
    return `Grok ${m[1]}`;
  });
  if (!hasSpecificGrok && /\bgrok\b/i.test(text)) {
    found.add('Grok');
  }

  // --- GLM ---
  let hasSpecificGlm = false;
  matchAll(/\b(?:chat)?glm[\s-]*(\d+(?:\.\d+)?)(?:[\s-]*(flash|air|plus|pro))?\b/gi, (m) => {
    hasSpecificGlm = true;
    if (m[2]) {
      const suf = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
      return `GLM-${m[1]} ${suf}`;
    }
    return `GLM-${m[1]}`;
  });
  if (!hasSpecificGlm && /\b(?:chatglm|glm)\b/i.test(text)) {
    found.add('GLM');
  }

  // --- Qwen ---
  let hasSpecificQwen = false;
  matchAll(/\bqwen[\s-]*(\d+(?:\.\d+)?)\b/gi, (m) => {
    hasSpecificQwen = true;
    return `Qwen ${m[1]}`;
  });
  if (!hasSpecificQwen && /\bqwen\b/i.test(text)) {
    found.add('Qwen');
  }

  // --- Gemma / Llama / Mistral / Kimi / MiniMax / SakuraLLM ---
  matchAll(/\bgemma[\s-]*(\d+(?:\.\d+)?)\b/gi, (m) => `Gemma ${m[1]}`);
  if (![...found].some((x) => x.startsWith('Gemma')) && /\bgemma\b/i.test(text)) found.add('Gemma');

  matchAll(/\bllama[\s-]*(\d+(?:\.\d+)?)\b/gi, (m) => `Llama ${m[1]}`);
  if (![...found].some((x) => x.startsWith('Llama')) && /\bllama\b/i.test(text)) found.add('Llama');

  if (/\bmistral|mixtral\b/i.test(text)) found.add('Mistral');
  if (/\bkimi\b/i.test(text)) found.add('Kimi');
  if (/\bminimax\b/i.test(text)) found.add('MiniMax');
  if (/\bsakura(?:llm)?\b/i.test(text)) found.add('SakuraLLM');

  // --- Classic MT engines ---
  if (/\bdeepl\b/i.test(text)) found.add('DeepL');
  if (/\bsugoi(?:\s*translator)?\b/i.test(text)) found.add('Sugoi Translator');
  if (/\bgoogle\s*(?:translate|tl|mtl)\b/i.test(text)) found.add('Google Translate');
  if (/\bpapago\b/i.test(text)) found.add('Papago');
  if (/\byandex(?:\s*translate)?\b/i.test(text)) found.add('Yandex Translate');
  if (/\btranslation engine generation\s*v\b/i.test(text)) found.add('Translation Engine Gen V');

  return Array.from(found).slice(0, 6);
}

function unescapePg(val) {
  if (val === undefined || val === null || val === '\\N') return '';
  if (!val.includes('\\')) return val;
  return val.replace(/\\([ntrb\\])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    if (ch === 'r') return '\r';
    if (ch === 'b') return '\b';
    return '\\';
  });
}

function toIntDate(val) {
  if (!val || val === '\\N') return 0;
  const digits = val.replace(/-/g, '');
  if (/^\d{8}$/.test(digits)) {
    const n = Number(digits);
    return n >= 99999999 ? 0 : n;
  }
  if (/^\d{6}$/.test(digits)) return Number(digits) * 100;
  if (/^\d{4}$/.test(digits)) return Number(digits) * 10000;
  return 0;
}

function toNum(val, fallback = 0) {
  if (!val || val === '\\N') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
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

function hasTable(dumpDir, tableName) {
  return (
    fs.existsSync(path.join(dumpDir, 'db', tableName)) &&
    fs.existsSync(path.join(dumpDir, 'db', `${tableName}.header`))
  );
}

function readHeaderMap(dumpDir, tableName) {
  const headerPath = path.join(dumpDir, 'db', `${tableName}.header`);
  const cols = fs.readFileSync(headerPath, 'utf8').trim().split('\t');
  const map = {};
  cols.forEach((c, i) => {
    map[c] = i;
  });
  return map;
}

function downloadAndExtractTables(workDir) {
  const archivePath = path.join(workDir, 'vndb-db-latest.tar.zst');
  console.log(`Downloading ${DUMP_URL} ...`);
  execFileSync('curl', ['-fsSL', '-o', archivePath, DUMP_URL], { stdio: 'inherit' });

  const tables = [
    'releases_titles',
    'releases_vn',
    'releases',
    'releases_platforms',
    'vn',
    'vn_titles',
    'images',
    'tags',
    'tags_vn',
  ];

  // List archive members so optional tables never fail extraction
  const listing = execFileSync(
    'tar',
    ['--use-compress-program=zstd', '-tf', archivePath],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  const available = new Set(listing.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));

  const toExtract = [];
  for (const t of tables) {
    for (const member of [`db/${t}`, `db/${t}.header`]) {
      if (available.has(member)) toExtract.push(member);
    }
  }

  console.log(`Extracting ${toExtract.length / 2} tables from dump...`);
  execFileSync(
    'tar',
    ['--use-compress-program=zstd', '-xf', archivePath, '-C', workDir, ...toExtract],
    { stdio: 'inherit' }
  );
}

async function main() {
  const args = parseArgs(process.argv);
  let workDir = args.dumpDir;
  let cleanup = false;

  if (!workDir) {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vndb-mtl-site-'));
    cleanup = true;
    downloadAndExtractTables(workDir);
  }

  try {
    // 1. Scan db/releases_titles -> collect MTL (rid, lang, title) AND human (rid -> Set<lang>)
    const rtCol = readHeaderMap(workDir, 'releases_titles');
    /** @type {Map<string, Map<string, string>>} rid -> Map<lang, title> */
    const mtlReleaseLangs = new Map();
    /** @type {Map<string, Set<string>>} rid -> Set<humanLang> */
    const humanReleaseLangs = new Map();

    await readTsv(path.join(workDir, 'db', 'releases_titles'), (cols) => {
      const rid = cols[rtCol.id];
      const lang = cols[rtCol.lang];
      if (!rid || !lang) return;
      const isMtl = cols[rtCol.mtl] === 't';
      if (isMtl) {
        const latin = rtCol.latin !== undefined ? unescapePg(cols[rtCol.latin]) : '';
        const title = rtCol.title !== undefined ? unescapePg(cols[rtCol.title]) : '';
        let map = mtlReleaseLangs.get(rid);
        if (!map) {
          map = new Map();
          mtlReleaseLangs.set(rid, map);
        }
        map.set(lang, latin || title);
      } else {
        let set = humanReleaseLangs.get(rid);
        if (!set) {
          set = new Set();
          humanReleaseLangs.set(rid, set);
        }
        set.add(lang);
      }
    });
    console.log(`Found ${mtlReleaseLangs.size.toLocaleString()} releases with at least one MTL language.`);

    // 2. Scan db/releases_vn -> find all VN IDs that have at least one MTL release
    const rvCol = readHeaderMap(workDir, 'releases_vn');
    /** @type {Set<string>} */
    const mtlVnIds = new Set();
    /** @type {Map<string, Array<{ rid: string, rtype: string }>>} vid -> MTL releases */
    const vnMtlRelLinks = new Map();
    /** @type {Map<string, Set<string>>} rid -> Set<vid> (for all releases linked to MTL VNs) */
    const relToMtlVns = new Map();

    // First pass on releases_vn: discover all MTL VN IDs
    await readTsv(path.join(workDir, 'db', 'releases_vn'), (cols) => {
      const rid = cols[rvCol.id];
      if (!mtlReleaseLangs.has(rid)) return;
      const vid = cols[rvCol.vid];
      if (!vid) return;
      mtlVnIds.add(vid);
      let list = vnMtlRelLinks.get(vid);
      if (!list) {
        list = [];
        vnMtlRelLinks.set(vid, list);
      }
      list.push({ rid, rtype: cols[rvCol.rtype] || '' });
    });
    console.log(`Found ${mtlVnIds.size.toLocaleString()} unique VNs with at least one MTL release.`);

    // Second pass on releases_vn: collect ALL releases (human + MTL) for those MTL VNs
    // so we know human languages, earliest release date, and platforms per VN
    /** @type {Map<string, Set<string>>} vid -> Set<humanLang> */
    const vnHumanLangs = new Map();
    /** @type {Map<string, boolean>} rid -> hasCompleteLink */
    const relIsComplete = new Map();

    await readTsv(path.join(workDir, 'db', 'releases_vn'), (cols) => {
      const vid = cols[rvCol.vid];
      if (!mtlVnIds.has(vid)) return;
      const rid = cols[rvCol.id];
      const rtype = cols[rvCol.rtype] || '';

      let vset = relToMtlVns.get(rid);
      if (!vset) {
        vset = new Set();
        relToMtlVns.set(rid, vset);
      }
      vset.add(vid);

      if (rtype === 'complete') relIsComplete.set(rid, true);

      // Human languages on this release (only count complete/partial, skip trial-only if possible)
      const hLangs = humanReleaseLangs.get(rid);
      if (hLangs && rtype !== 'trial') {
        let set = vnHumanLangs.get(vid);
        if (!set) {
          set = new Set();
          vnHumanLangs.set(vid, set);
        }
        for (const l of hLangs) set.add(l);
      }
    });

    // Free humanReleaseLangs memory
    humanReleaseLangs.clear();

    // 3. Scan db/releases -> metadata + notes for all releases linked to MTL VNs
    const overrides = loadOverrides(args.overrides);
    const rCol = readHeaderMap(workDir, 'releases');
    /** @type {Map<string, { patch: boolean, official: boolean, released: number, title: string, models: string[] }>} */
    const mtlReleaseMeta = new Map();
    /** @type {Map<string, number>} vid -> earliest release date (YYYYMMDD) */
    const vnEarliestDate = new Map();
    let releasesWithModels = 0;

    await readTsv(path.join(workDir, 'db', 'releases'), (cols) => {
      const rid = cols[rCol.id];
      const linkedVns = relToMtlVns.get(rid);
      if (!linkedVns) return;

      const released = toIntDate(cols[rCol.released]);
      if (mtlReleaseLangs.has(rid)) {
        const notes = rCol.notes !== undefined ? unescapePg(cols[rCol.notes]) : '';
        const overrideModels = Array.isArray(overrides.releases[rid])
          ? overrides.releases[rid].map(cleanModelName).filter(Boolean)
          : null;
        const models = overrideModels && overrideModels.length > 0
          ? overrideModels
          : extractModelsFromNotes(notes);
        if (models.length > 0) releasesWithModels++;

        mtlReleaseMeta.set(rid, {
          patch: cols[rCol.patch] === 't',
          official: cols[rCol.official] === 't',
          released,
          title: rCol.title !== undefined ? unescapePg(cols[rCol.title]) : '',
          models,
        });
      }

      if (released > 0 && relIsComplete.get(rid)) {
        for (const vid of linkedVns) {
          const prev = vnEarliestDate.get(vid) || 0;
          if (prev === 0 || released < prev) {
            vnEarliestDate.set(vid, released);
          }
        }
      }
    });
    console.log(`Detected AI/MT model info on ${releasesWithModels.toLocaleString()} MTL releases.`);

    // 4. Optional: db/releases_platforms -> platforms per MTL VN
    /** @type {Map<string, Set<string>>} */
    const vnPlatforms = new Map();
    if (hasTable(workDir, 'releases_platforms')) {
      const rpCol = readHeaderMap(workDir, 'releases_platforms');
      await readTsv(path.join(workDir, 'db', 'releases_platforms'), (cols) => {
        const rid = cols[rpCol.id];
        const linkedVns = relToMtlVns.get(rid);
        if (!linkedVns) return;
        const plat = cols[rpCol.platform];
        if (!plat) return;
        for (const vid of linkedVns) {
          let set = vnPlatforms.get(vid);
          if (!set) {
            set = new Set();
            vnPlatforms.set(vid, set);
          }
          set.add(plat);
        }
      });
    }

    // 5. Scan db/vn -> core VN metadata
    /** @type {Map<string, object>} */
    const vnCore = new Map();
    /** @type {Set<string>} */
    const neededImages = new Set();

    if (hasTable(workDir, 'vn')) {
      const vCol = readHeaderMap(workDir, 'vn');
      await readTsv(path.join(workDir, 'db', 'vn'), (cols) => {
        const vid = cols[vCol.id];
        if (!mtlVnIds.has(vid)) return;

        const img =
          (vCol.c_image !== undefined && cols[vCol.c_image] !== '\\N' && cols[vCol.c_image]) ||
          (vCol.image !== undefined && cols[vCol.image] !== '\\N' && cols[vCol.image]) ||
          '';
        if (img) neededImages.add(img);

        let rating = toNum(vCol.c_rating !== undefined ? cols[vCol.c_rating] : '', 0);
        // Normalize rating to 0..1000 scale (e.g. 860 = 8.60)
        if (rating > 0 && rating <= 100) rating = Math.round(rating * 10);

        const vc = toNum(vCol.c_votecount !== undefined ? cols[vCol.c_votecount] : '', 0);
        const len = toNum(vCol.length !== undefined ? cols[vCol.length] : '', 0);
        const lenMin = toNum(vCol.c_length !== undefined ? cols[vCol.c_length] : '', 0);
        const olang = vCol.olang !== undefined ? unescapePg(cols[vCol.olang]) : '';
        const alias = vCol.alias !== undefined ? unescapePg(cols[vCol.alias]).replace(/\n+/g, ', ') : '';
        const title = vCol.title !== undefined ? unescapePg(cols[vCol.title]) : '';

        vnCore.set(vid, {
          id: vid,
          t: title,
          ot: '',
          al: alias.slice(0, 140),
          ol: olang,
          r: rating,
          vc,
          len,
          lm: lenMin,
          img,
          sx: 0,
          vl: 0,
        });
      });
    }

    // 6. Optional: db/vn_titles -> primary romanized title + original title
    if (hasTable(workDir, 'vn_titles')) {
      const vtCol = readHeaderMap(workDir, 'vn_titles');
      await readTsv(path.join(workDir, 'db', 'vn_titles'), (cols) => {
        const vid = cols[vtCol.id];
        const vn = vnCore.get(vid);
        if (!vn) return;
        const lang = cols[vtCol.lang];
        const title = unescapePg(cols[vtCol.title]);
        const latin = vtCol.latin !== undefined ? unescapePg(cols[vtCol.latin]) : '';

        if (lang === vn.ol) {
          if (!vn.t) vn.t = latin || title;
          if (!vn.ot && title && title !== vn.t) vn.ot = title;
        } else if (lang === 'en' && !vn.t) {
          vn.t = latin || title;
        }
      });
    }

    // 7. Optional: db/images -> sexual/violence rating for cover blur
    if (hasTable(workDir, 'images') && neededImages.size > 0) {
      const iCol = readHeaderMap(workDir, 'images');
      /** @type {Map<string, { sx: number, vl: number }>} */
      const imgFlags = new Map();
      await readTsv(path.join(workDir, 'db', 'images'), (cols) => {
        const id = cols[iCol.id];
        if (!neededImages.has(id)) return;
        let sx = toNum(iCol.c_sexual_avg !== undefined ? cols[iCol.c_sexual_avg] : '', 0);
        let vl = toNum(iCol.c_violence_avg !== undefined ? cols[iCol.c_violence_avg] : '', 0);
        // Dump stores 0..200 smallint; normalize to 0..2 with 2 decimals
        if (sx > 2) sx = Math.round(sx) / 100;
        if (vl > 2) vl = Math.round(vl) / 100;
        imgFlags.set(id, { sx: Number(sx.toFixed(2)), vl: Number(vl.toFixed(2)) });
      });
      for (const vn of vnCore.values()) {
        if (!vn.img) continue;
        const f = imgFlags.get(vn.img);
        if (f) {
          vn.sx = f.sx;
          vn.vl = f.vl;
        }
      }
    }

    // 8. Optional: db/tags + db/tags_vn -> top non-spoiler tags per MTL VN
    /** @type {Map<string, [string, string]>} tagId -> [name, cat] */
    const allTags = new Map();
    if (hasTable(workDir, 'tags')) {
      const tCol = readHeaderMap(workDir, 'tags');
      await readTsv(path.join(workDir, 'db', 'tags'), (cols) => {
        const id = cols[tCol.id];
        if (!id) return;
        if (tCol.searchable !== undefined && cols[tCol.searchable] === 'f') return;
        const name = unescapePg(cols[tCol.name]);
        const cat = tCol.cat !== undefined ? cols[tCol.cat] : 'cont';
        allTags.set(id, [name, cat]);
      });
    }

    /** @type {Map<string, Map<string, { sum: number, cnt: number }>>} vid -> tagId -> score */
    const vnTagScores = new Map();
    if (hasTable(workDir, 'tags_vn') && allTags.size > 0) {
      const tvCol = readHeaderMap(workDir, 'tags_vn');
      await readTsv(path.join(workDir, 'db', 'tags_vn'), (cols) => {
        const vid = cols[tvCol.vid];
        if (!mtlVnIds.has(vid)) return;
        if (tvCol.ignore !== undefined && cols[tvCol.ignore] === 't') return;
        if (tvCol.lie !== undefined && cols[tvCol.lie] === 't') return;
        const spoil = toNum(tvCol.spoiler !== undefined ? cols[tvCol.spoiler] : '0', 0);
        if (spoil > 0) return; // skip spoiler tags
        const tag = cols[tvCol.tag];
        if (!allTags.has(tag)) return;
        const vote = toNum(cols[tvCol.vote], 0);

        let tmap = vnTagScores.get(vid);
        if (!tmap) {
          tmap = new Map();
          vnTagScores.set(vid, tmap);
        }
        let rec = tmap.get(tag);
        if (!rec) {
          rec = { sum: 0, cnt: 0 };
          tmap.set(tag, rec);
        }
        rec.sum += vote;
        rec.cnt += 1;
      });
    }

    // 9. Assemble final catalog + userscript mtl-index
    const usedTags = {};
    const byLangIndex = {};
    const langCounts = {};
    const modelCounts = {};
    const familyCounts = {};
    const vnsOut = [];

    for (const vid of mtlVnIds) {
      const core = vnCore.get(vid) || {
        id: vid,
        t: vid,
        ot: '',
        al: '',
        ol: '',
        r: 0,
        vc: 0,
        len: 0,
        lm: 0,
        img: '',
        sx: 0,
        vl: 0,
      };

      const links = vnMtlRelLinks.get(vid) || [];
      const mtlByLang = {};
      const vnOverrideModels = Array.isArray(overrides.vns[vid])
        ? overrides.vns[vid].map(cleanModelName).filter(Boolean)
        : [];

      for (const { rid, rtype } of links) {
        const langsMap = mtlReleaseLangs.get(rid);
        if (!langsMap) continue;
        const meta = mtlReleaseMeta.get(rid) || { patch: false, official: false, released: 0, title: '', models: [] };
        const isComplete = rtype === 'complete';
        const relModels = meta.models && meta.models.length > 0 ? meta.models : vnOverrideModels;

        for (const [lang, relTitle] of langsMap.entries()) {
          if (!mtlByLang[lang]) {
            mtlByLang[lang] = { p: 0, f: 0, o: 0, u: 0, c: 0, d: 0, r: [] };
          }
          const e = mtlByLang[lang];
          if (meta.patch) e.p = 1;
          else e.f = 1;
          if (meta.official) e.o = 1;
          else e.u = 1;
          if (isComplete) e.c = 1;
          if (meta.released > e.d) e.d = meta.released;

          if (!e.r.some((x) => x[0] === rid)) {
            const relTuple = [
              rid,
              (relTitle || meta.title || rid).slice(0, 100),
              meta.patch ? 1 : 0,
              meta.official ? 1 : 0,
              isComplete ? 1 : 0,
              meta.released,
            ];
            if (relModels.length > 0) relTuple.push(relModels);
            e.r.push(relTuple);
          }
        }
      }

      // Count unique models/families per VN for stats
      const vnModelsSeen = new Set();
      const vnFamiliesSeen = new Set();
      for (const e of Object.values(mtlByLang)) {
        for (const rel of e.r) {
          const mods = rel[6] || [];
          for (const m of mods) {
            vnModelsSeen.add(m);
            vnFamiliesSeen.add(modelFamily(m));
          }
        }
      }
      for (const m of vnModelsSeen) modelCounts[m] = (modelCounts[m] || 0) + 1;
      for (const f of vnFamiliesSeen) familyCounts[f] = (familyCounts[f] || 0) + 1;

      // Sort each language's releases newest first and cap at 12
      for (const [lang, e] of Object.entries(mtlByLang)) {
        e.r.sort((a, b) => b[5] - a[5]);
        if (e.r.length > 12) e.r.length = 12;

        langCounts[lang] = (langCounts[lang] || 0) + 1;
        if (!byLangIndex[lang]) byLangIndex[lang] = {};
        byLangIndex[lang][vid] = {
          p: e.p,
          f: e.f,
          o: e.o,
          u: e.u,
          c: e.c,
          d: e.d,
          r: e.r.slice(0, 8).map((x) => x[0]),
        };
      }

      // Top 12 tags by weighted score (avg * log2(cnt + 1))
      const topTags = [];
      const tmap = vnTagScores.get(vid);
      if (tmap) {
        const ranked = [];
        for (const [tid, rec] of tmap.entries()) {
          const avg = rec.sum / rec.cnt;
          if (avg < 1.0) continue;
          ranked.push({ tid, score: avg * Math.log2(rec.cnt + 1.5) });
        }
        ranked.sort((a, b) => b.score - a.score);
        for (const item of ranked.slice(0, 12)) {
          topTags.push(item.tid);
          if (!usedTags[item.tid]) {
            usedTags[item.tid] = allTags.get(item.tid);
          }
        }
      }

      const humanLangs = Array.from(vnHumanLangs.get(vid) || []).sort();
      const platforms = Array.from(vnPlatforms.get(vid) || []).sort();
      const relDate = vnEarliestDate.get(vid) || 0;

      const vnRecord = {
        id: core.id,
        t: core.t || core.id,
        ol: core.ol,
        r: core.r,
        vc: core.vc,
        len: core.len,
        rel: relDate,
        hl: humanLangs,
        pl: platforms,
        tg: topTags,
        mtl: mtlByLang,
      };
      if (core.ot) vnRecord.ot = core.ot;
      if (core.al) vnRecord.al = core.al;
      if (core.img) vnRecord.img = core.img;
      if (core.sx > 0) vnRecord.sx = core.sx;
      if (core.vl > 0) vnRecord.vl = core.vl;

      vnsOut.push(vnRecord);
    }

    // Default sort by latest MTL date desc, then Bayesian rating desc
    vnsOut.sort((a, b) => (b.r - a.r) || (b.vc - a.vc));

    const updatedAt = new Date().toISOString();
    const outDir = path.resolve(args.outDir);
    fs.mkdirSync(outDir, { recursive: true });

    const catalogPath = path.join(outDir, 'catalog.json');
    const catalogPayload = {
      updatedAt,
      source: 'vndb-db-latest.tar.zst',
      stats: {
        totalVns: vnsOut.length,
        totalMtlReleases: mtlReleaseLangs.size,
        releasesWithModels,
        byLang: langCounts,
        models: modelCounts,
        modelFamilies: familyCounts,
      },
      tags: usedTags,
      vns: vnsOut,
    };
    fs.writeFileSync(catalogPath, JSON.stringify(catalogPayload));

    const indexPath = path.join(outDir, 'mtl-index.json');
    const indexPayload = {
      updatedAt,
      source: 'vndb-db-latest.tar.zst',
      byLang: byLangIndex,
    };
    fs.writeFileSync(indexPath, JSON.stringify(indexPayload));

    console.log(`Wrote ${catalogPath} (${(fs.statSync(catalogPath).size / 1024).toFixed(1)} KB)`);
    console.log(`Wrote ${indexPath} (${(fs.statSync(indexPath).size / 1024).toFixed(1)} KB)`);
    console.log(
      'Languages:',
      Object.entries(langCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([l, c]) => `${l}:${c}`)
        .join(', ')
    );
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
