#!/usr/bin/env node
/**
 * Build LLM-friendly evaluation packets for every hosted JP/EN script.
 *
 * Generates (inside --site-dir, default "site"):
 *   - llms.txt                           Entry point & instructions for LLM agents
 *   - scripts/catalog.tsv                Compact tab-separated script index (~7 KB)
 *   - scripts/<id>/eval.txt              Per-script diagnostics + stratified scene samples (~15-25 KB)
 *   - scripts/compare/<idA>__<idB>.txt   Pre-aligned side-by-side eval packet for multi-script VNs
 *
 * Runs in GitHub Actions after build-site-data.mjs and before compress-scripts.mjs
 * (so it reads fresh catalog.json model metadata and uncompressed script chunks).
 *
 * Usage: node scripts/build-eval-packets.mjs [--site-dir site] [--base-url https://desidia-cyber.github.io/vndb-mtl-directory]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const siteDir = path.resolve(argVal('--site-dir', 'site'));
const baseUrl = argVal('--base-url', 'https://desidia-cyber.github.io/vndb-mtl-directory').replace(/\/+$/, '');
const scriptsDir = path.join(siteDir, 'scripts');

// ---- helpers --------------------------------------------------------------

const reflowJp = (s) => String(s || '').replace(/\n+/g, '').trim();
const reflowEn = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
const oneLine = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(2)}%` : '0.00%');
const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
const trunc = (s, max = 140) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

// Strip inline furigana & whitespace for alignment / length checks
const stripFurigana = (s) =>
  String(s || '')
    .replace(/《[^》]{1,30}》/g, '')
    .replace(/\[[^\]]{1,24}\]/g, '')
    .replace(/<[^>]{1,24}>/g, '');

const normJp = (s) =>
  stripFurigana(s)
    .replace(/[\s\u3000「」『』（）()【】《》〈〉"'"'・…―—\-.,!?！？、。~～♪♡♥]/g, '')
    .trim();

const sectionStem = (name) =>
  String(name || '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/, '');

// Regexes for automated whole-script health checks
// Hiragana, Katakana, CJK Unified Ideographs (excludes punctuation like … or ―)
const RE_JP_CHAR = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff]/;
// Common leftover engine tags / placeholders / mojibake / control artifacts
const RE_ENGINE_TAG =
  /(?:\\[nrkltwc]\b|%[sd0-9]|<[a-zA-Z_][a-zA-Z0-9_=:-]{1,20}>|\{[a-zA-Z_][a-zA-Z0-9_=:-]{1,20}\}|\$[a-zA-Z_][a-zA-Z0-9_]+|\uFFFD)/;
// Fast O(n) MTL stuttering / repetition loop detector (avoids regex backtracking & onomatopoeia false positives)
function hasRepeatLoop(en) {
  if (en.length < 30) return false;
  const words = en.toLowerCase().match(/[a-z']{2,}/g);
  if (!words || words.length < 5) return false;
  // 1. Same 4+ letter word repeated 5+ times in a row
  let run = 1;
  for (let i = 1; i < words.length; i++) {
    if (words[i] === words[i - 1] && words[i].length >= 4) {
      if (++run >= 5) return true;
    } else {
      run = 1;
    }
  }
  // 2. Same 3-to-6 word phrase repeated 3+ times consecutively
  if (words.length >= 9) {
    for (let k = 3; k <= 6; k++) {
      if (words.length < k * 3) break;
      for (let i = 0; i <= words.length - k * 3; i++) {
        let match = true;
        for (let j = 0; j < k; j++) {
          if (words[i + j] !== words[i + k + j] || words[i + j] !== words[i + k * 2 + j]) {
            match = false;
            break;
          }
        }
        if (match) return true;
      }
    }
  }
  return false;
}
const RE_KANJI = /[\u4e00-\u9fff]/g;
const RE_PUNCT_ONLY = /^[\s\u3000「」『』（）()【】…―—\-.,!?！？、。・~～♪♡♥0-9a-zA-Z]+$/;

function loadCatalogModels() {
  const catPath = path.join(siteDir, 'data', 'catalog.json');
  const vnById = new Map();
  const relModels = new Map(); // rid -> string[]
  let updatedAt = '';
  if (!fs.existsSync(catPath)) return { vnById, relModels, updatedAt };
  try {
    const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
    updatedAt = cat.updatedAt || '';
    for (const vn of cat.vns || []) {
      vnById.set(vn.id, vn);
      for (const info of Object.values(vn.mtl || {})) {
        for (const rel of info.r || []) {
          const rid = rel[0];
          const models = rel[6] || [];
          if (rid && models.length) relModels.set(rid, models);
        }
      }
    }
  } catch (err) {
    console.warn(`Warning: could not parse ${catPath}: ${err.message}`);
  }
  return { vnById, relModels, updatedAt };
}

function getScriptModels(entry, relModels) {
  const set = new Set();
  for (const rid of entry.releases || []) {
    for (const m of relModels.get(rid) || []) set.add(m);
  }
  return [...set];
}

function loadAllSections(scriptId) {
  const metaPath = path.join(scriptsDir, scriptId, 'meta.json');
  if (!fs.existsSync(metaPath)) return null;
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const fileCache = new Map();
  const readChunk = (relFile) => {
    if (!fileCache.has(relFile)) {
      const p = path.join(scriptsDir, relFile);
      fileCache.set(relFile, JSON.parse(fs.readFileSync(p, 'utf8')));
    }
    return fileCache.get(relFile);
  };

  const flatSections = [];
  let globalOffset = 0;
  for (let ci = 0; ci < (meta.chapters || []).length; ci++) {
    const ch = meta.chapters[ci];
    for (let si = 0; si < (ch.sections || []).length; si++) {
      const s = ch.sections[si];
      const file = s.f || ch.file;
      const idx = s.f ? s.o : si;
      const chunk = readChunk(file);
      const secData = (chunk.sections && chunk.sections[idx]) || { lines: [] };
      const lines = secData.lines || [];
      flatSections.push({
        ci,
        si,
        chapterName: ch.name || `Chapter ${ci + 1}`,
        sectionName: s.name || `Scene ${si + 1}`,
        globalStart: globalOffset,
        lines,
      });
      globalOffset += lines.length;
    }
  }
  return { meta, flatSections, totalLines: globalOffset };
}

// ---- diagnostics ----------------------------------------------------------

function analyzeScript(flatSections) {
  let total = 0;
  let storyLines = 0; // dialogue + narration (not h/u/s)
  let dialogueLines = 0;
  let narrationLines = 0;
  let choiceLines = 0;
  let uiLines = 0;

  let blankEn = 0;
  let blankJp = 0;
  let jpLeakCount = 0;
  let tagArtifactCount = 0;
  let repeatLoopCount = 0;
  let shortRatioCount = 0;
  let longRatioCount = 0;

  const jpLeakSamples = [];
  const tagSamples = [];
  const repeatSamples = [];
  const ratioSamples = [];

  // Speaker mapping: jpSpk -> Map<enSpk, count>
  const speakerMap = new Map();
  const speakerTotals = new Map();

  for (const sec of flatSections) {
    const locPrefix = `${sec.chapterName} / ${sec.sectionName}`;
    for (let i = 0; i < sec.lines.length; i++) {
      const [kind, spkJpRaw, rawJp, spkEnRaw, rawEn] = sec.lines[i];
      if (kind === 'h') continue;
      total++;
      if (kind === 'c') choiceLines++;
      else if (kind === 'u' || kind === 's') uiLines++;
      else {
        storyLines++;
        if (spkJpRaw || spkEnRaw) dialogueLines++;
        else narrationLines++;
      }

      const jp = reflowJp(rawJp);
      const en = reflowEn(rawEn);
      const spkJp = oneLine(spkJpRaw);
      const spkEn = oneLine(spkEnRaw);

      if (spkJp && !spkJp.startsWith('#')) {
        speakerTotals.set(spkJp, (speakerTotals.get(spkJp) || 0) + 1);
        let m = speakerMap.get(spkJp);
        if (!m) {
          m = new Map();
          speakerMap.set(spkJp, m);
        }
        const key = spkEn || '(blank)';
        m.set(key, (m.get(key) || 0) + 1);
      }

      if (jp && !en) {
        blankEn++;
        continue;
      }
      if (!jp && en) {
        blankJp++;
        continue;
      }
      if (!jp && !en) continue;

      const loc = `${locPrefix} #${i + 1}`;

      // 1. Untranslated Japanese characters inside English text
      if (RE_JP_CHAR.test(en)) {
        jpLeakCount++;
        if (jpLeakSamples.length < 5) {
          jpLeakSamples.push({ loc, jp: trunc(jp, 90), en: trunc(en, 110) });
        }
      }

      // 2. Leftover engine tags / placeholders / mojibake
      if (RE_ENGINE_TAG.test(en)) {
        tagArtifactCount++;
        if (tagSamples.length < 5) {
          tagSamples.push({ loc, en: trunc(en, 110) });
        }
      }

      // 3. Repetition / stutter loops
      if (hasRepeatLoop(en)) {
        repeatLoopCount++;
        if (repeatSamples.length < 4) {
          repeatSamples.push({ loc, en: trunc(en, 110) });
        }
      }

      // 4. Severe length-ratio anomalies (only on substantive JP story lines >= 18 chars)
      if (kind !== 'u' && kind !== 's') {
        const jpClean = stripFurigana(jp);
        const jpLen = jpClean.length;
        const enLen = en.length;
        if (jpLen >= 18 && !RE_PUNCT_ONLY.test(jpClean)) {
          const ratio = enLen / jpLen;
          if (ratio < 0.75) {
            shortRatioCount++;
            if (ratioSamples.length < 5) {
              ratioSamples.push({ type: 'short', ratio, loc, jp: trunc(jpClean, 90), en: trunc(en, 100) });
            }
          } else if (ratio > 6.5 && enLen > 140) {
            longRatioCount++;
            if (ratioSamples.length < 5) {
              ratioSamples.push({ type: 'long', ratio, loc, jp: trunc(jpClean, 90), en: trunc(en, 120) });
            }
          }
        }
      }
    }
  }

  // Top speakers & consistency
  const topSpeakers = [...speakerTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([jp, count]) => {
      const variants = [...speakerMap.get(jp).entries()].sort((a, b) => b[1] - a[1]);
      return { jp, count, variants };
    });

  // Speakers with notable inconsistency (top 2nd variant >= 3 occurrences and >= 3% of lines)
  const inconsistentSpeakers = [];
  for (const [jp, count] of speakerTotals.entries()) {
    if (count < 10) continue;
    const variants = [...speakerMap.get(jp).entries()].sort((a, b) => b[1] - a[1]);
    if (variants.length > 1 && variants[1][1] >= 3 && variants[1][1] / count >= 0.03) {
      inconsistentSpeakers.push({ jp, count, variants: variants.slice(0, 5) });
    }
  }
  inconsistentSpeakers.sort((a, b) => b.count - a.count);

  return {
    total,
    storyLines,
    dialogueLines,
    narrationLines,
    choiceLines,
    uiLines,
    blankEn,
    blankJp,
    jpLeakCount,
    tagArtifactCount,
    repeatLoopCount,
    shortRatioCount,
    longRatioCount,
    jpLeakSamples,
    tagSamples,
    repeatSamples,
    ratioSamples,
    topSpeakers,
    inconsistentSpeakers: inconsistentSpeakers.slice(0, 10),
  };
}

// ---- stratified scene sampling --------------------------------------------

function isStoryLine(line) {
  const [kind, , rawJp, , rawEn] = line;
  if (kind === 'h' || kind === 'u' || kind === 's') return false;
  const jp = reflowJp(rawJp);
  const en = reflowEn(rawEn);
  return jp.length > 0 && en.length > 0;
}

function isSubstantiveSection(sec) {
  const chLower = sec.chapterName.toLowerCase();
  if (/(menu|system|extra|gallery|glossary|config|ui\b|debug|misc)/i.test(chLower)) return false;
  let story = 0;
  for (const l of sec.lines) if (isStoryLine(l)) story++;
  return story >= 25;
}

function scoreWindow(lines, start, len, mode) {
  const end = Math.min(lines.length, start + len);
  if (end - start < 10) return -1;
  let story = 0;
  let totalJpChars = 0;
  let totalKanji = 0;
  let narrationChars = 0;
  let speakers = new Set();
  let speakerSwitches = 0;
  let lastSpk = '';

  for (let i = start; i < end; i++) {
    const l = lines[i];
    if (!isStoryLine(l)) continue;
    story++;
    const jp = stripFurigana(reflowJp(l[2]));
    const spk = oneLine(l[1] || l[3]);
    totalJpChars += jp.length;
    const km = jp.match(RE_KANJI);
    if (km) totalKanji += km.length;
    if (spk) {
      speakers.add(spk);
      if (lastSpk && spk !== lastSpk) speakerSwitches++;
      lastSpk = spk;
    } else {
      narrationChars += jp.length;
    }
  }
  if (story < Math.min(12, len * 0.6)) return -1;

  if (mode === 'prose') {
    // Prefer rich narration / literary passages with high character & kanji density
    const avgLen = totalJpChars / story;
    const kanjiDensity = totalKanji / Math.max(1, totalJpChars);
    return narrationChars * 0.8 + avgLen * 12 + kanjiDensity * 400;
  }
  if (mode === 'dialogue') {
    // Prefer lively multi-speaker exchanges
    return speakers.size * 50 + speakerSwitches * 18 + Math.min(totalJpChars, 900) * 0.2;
  }
  // Balanced story window (for early / mid / late)
  const avgLen = totalJpChars / story;
  return story * 5 + Math.min(avgLen, 50) * 2 + Math.min(speakers.size, 4) * 15;
}

function pickBestWindowInSection(sec, winSize, mode) {
  const lines = sec.lines;
  if (lines.length <= winSize) return { start: 0, end: lines.length, score: scoreWindow(lines, 0, lines.length, mode) };
  let bestStart = 0;
  let bestScore = -1;
  const step = Math.max(4, Math.floor(winSize / 3));
  for (let i = 0; i <= lines.length - winSize; i += step) {
    const sc = scoreWindow(lines, i, winSize, mode);
    if (sc > bestScore) {
      bestScore = sc;
      bestStart = i;
    }
  }
  return { start: bestStart, end: Math.min(lines.length, bestStart + winSize), score: bestScore };
}

function pickStratifiedExcerpts(flatSections) {
  const storySecs = flatSections.filter(isSubstantiveSection);
  const pool = storySecs.length >= 3 ? storySecs : flatSections.filter((s) => s.lines.length >= 10);
  if (!pool.length) return [];

  const totalPoolLines = pool.reduce((a, s) => a + s.lines.length, 0);
  const sectionAtFraction = (frac, usedSet) => {
    const target = totalPoolLines * frac;
    let acc = 0;
    let best = pool[0];
    let bestDist = Infinity;
    for (const s of pool) {
      const mid = acc + s.lines.length / 2;
      const dist = Math.abs(mid - target);
      if (!usedSet.has(s) && dist < bestDist) {
        bestDist = dist;
        best = s;
      }
      acc += s.lines.length;
    }
    return best;
  };

  const excerpts = [];
  const usedSecs = new Set();

  // 1-3: Early (~10%), Mid (~45%), Late (~80%)
  const positions = [
    { label: 'Early story (~10%)', frac: 0.10, size: 22 },
    { label: 'Mid-game (~45%)', frac: 0.45, size: 22 },
    { label: 'Late-game (~80%)', frac: 0.80, size: 22 },
  ];
  for (const pos of positions) {
    const sec = sectionAtFraction(pos.frac, usedSecs);
    if (!sec || usedSecs.has(sec)) continue;
    usedSecs.add(sec);
    const win = pickBestWindowInSection(sec, pos.size, 'balanced');
    excerpts.push({ label: pos.label, sec, start: win.start, end: win.end });
  }

  // 4-5: Highest-signal prose & dialogue passages across a stride of up to 40 candidate sections
  const stride = Math.max(1, Math.floor(pool.length / 40));
  const candidates = pool.filter((s, idx) => idx % stride === 0 && !usedSecs.has(s));

  for (const { label, mode, size } of [
    { label: 'Dense prose / narration (auto-selected)', mode: 'prose', size: 20 },
    { label: 'Multi-speaker dialogue (auto-selected)', mode: 'dialogue', size: 24 },
  ]) {
    let best = null;
    for (const sec of candidates) {
      if (usedSecs.has(sec)) continue;
      const win = pickBestWindowInSection(sec, size, mode);
      if (win.score > 0 && (!best || win.score > best.score)) {
        best = { label, sec, start: win.start, end: win.end, score: win.score };
      }
    }
    if (best) {
      usedSecs.add(best.sec);
      excerpts.push(best);
    }
  }

  return excerpts;
}

function formatExcerptLines(sec, start, end, maxChars = 3600) {
  const out = [];
  let chars = 0;
  let emitted = 0;
  let lastLineNum = start;
  for (let i = start; i < end; i++) {
    const [kind, spkJpRaw, rawJp, spkEnRaw, rawEn] = sec.lines[i];
    if (kind === 'h') continue;
    const jp = reflowJp(rawJp);
    const en = reflowEn(rawEn);
    if (!jp && !en) continue;
    const spkJp = oneLine(spkJpRaw);
    const spkEn = oneLine(spkEnRaw);
    const tag = kind === 'c' ? '[Choice] ' : kind === 'u' ? '[UI] ' : '';
    const spkPart =
      spkJp || spkEn
        ? `${spkJp || '-'}${spkEn && spkEn !== spkJp ? ` / ${spkEn}` : ''}: `
        : '';
    const block = `[#${i + 1}] ${tag}${spkPart}\n  JP: ${jp || '(blank)'}\n  EN: ${en || '(untranslated)'}`;
    if (emitted >= 8 && chars + block.length > maxChars) break;
    out.push(block);
    chars += block.length + 1;
    emitted++;
    lastLineNum = i + 1;
  }
  return { text: out.join('\n'), lastLineNum };
}

function formatDiagnosticsBlock(d) {
  const lines = [];
  lines.push(`Lines: ${fmtNum(d.total)} total (${fmtNum(d.dialogueLines)} dialogue, ${fmtNum(d.narrationLines)} narration, ${fmtNum(d.choiceLines)} choices, ${fmtNum(d.uiLines)} UI/other)`);
  lines.push(`Missing EN (blank translation): ${fmtNum(d.blankEn)} (${pct(d.blankEn, d.total)})`);
  if (d.blankJp) lines.push(`JP-only blank (EN without JP): ${fmtNum(d.blankJp)} (${pct(d.blankJp, d.total)})`);
  lines.push(`Untranslated JP chars in EN: ${fmtNum(d.jpLeakCount)} (${pct(d.jpLeakCount, d.total)})`);
  lines.push(`Leftover engine tags / placeholders: ${fmtNum(d.tagArtifactCount)} (${pct(d.tagArtifactCount, d.total)})`);
  lines.push(`Repetition / stutter loops: ${fmtNum(d.repeatLoopCount)}`);
  lines.push(`Length-ratio outliers (short / long): ${fmtNum(d.shortRatioCount)} / ${fmtNum(d.longRatioCount)}`);

  if (d.jpLeakSamples.length) {
    lines.push('');
    lines.push('Sample JP leakage in EN:');
    for (const s of d.jpLeakSamples) lines.push(`  - [${s.loc}] JP: ${s.jp} | EN: ${s.en}`);
  }
  if (d.tagSamples.length) {
    lines.push('');
    lines.push('Sample engine tags / placeholders in EN:');
    for (const s of d.tagSamples) lines.push(`  - [${s.loc}] ${s.en}`);
  }
  if (d.repeatSamples.length) {
    lines.push('');
    lines.push('Sample repetition loops in EN:');
    for (const s of d.repeatSamples) lines.push(`  - [${s.loc}] ${s.en}`);
  }
  if (d.ratioSamples.length) {
    lines.push('');
    lines.push('Sample length-ratio outliers:');
    for (const s of d.ratioSamples) {
      lines.push(`  - [${s.loc}] (${s.type}, ${s.ratio.toFixed(2)}x) JP: ${s.jp} | EN: ${s.en}`);
    }
  }

  if (d.topSpeakers.length) {
    lines.push('');
    lines.push('Top speakers (JP -> EN renderings):');
    for (const sp of d.topSpeakers) {
      const rendered = sp.variants
        .slice(0, 4)
        .map(([en, c]) => `${en} (${c})`)
        .join(', ');
      lines.push(`  - ${sp.jp} [${sp.count}]: ${rendered}`);
    }
  }
  if (d.inconsistentSpeakers.length) {
    lines.push('');
    lines.push('Speakers with multiple EN name variants (>=3% secondary):');
    for (const sp of d.inconsistentSpeakers) {
      const rendered = sp.variants.map(([en, c]) => `${en} (${c})`).join(', ');
      lines.push(`  - ${sp.jp} [${sp.count}]: ${rendered}`);
    }
  }
  return lines.join('\n');
}

function buildSingleEvalPacket(entry, vn, models, loaded, diag) {
  const rels = (entry.releases || []).map((rid) => `${rid} (https://vndb.org/${rid})`).join(', ') || 'unlinked';
  const readerUrl = `${baseUrl}/#script=${encodeURIComponent(entry.id)}`;
  const excerpts = pickStratifiedExcerpts(loaded.flatSections);

  const out = [];
  out.push(`# Translation Eval Packet: ${entry.title || (vn && vn.t) || entry.id}`);
  out.push(`Script ID: ${entry.id}`);
  out.push(`VNDB: ${entry.vid} (https://vndb.org/${entry.vid})`);
  out.push(`Release(s): ${rels}`);
  out.push(`Model(s): ${models.length ? models.join(', ') : 'unspecified'}`);
  out.push(`Chapters: ${loaded.meta.chapters.length} | Total lines: ${fmtNum(loaded.totalLines)}`);
  if (entry.added) out.push(`Script added: ${entry.added}${entry.updated && entry.updated !== entry.added ? ` (updated ${entry.updated})` : ''}`);
  if (entry.note) out.push(`Note: ${entry.note}`);
  out.push(`Reader URL: ${readerUrl}`);
  out.push('');
  out.push('## Whole-Script Automated Diagnostics');
  out.push(formatDiagnosticsBlock(diag));
  out.push('');
  out.push(`## Stratified Scene Excerpts (${excerpts.length} contiguous passages)`);
  for (let i = 0; i < excerpts.length; i++) {
    const ex = excerpts[i];
    const formatted = formatExcerptLines(ex.sec, ex.start, ex.end);
    out.push('');
    out.push(`### Excerpt ${i + 1}: ${ex.label} — ${ex.sec.chapterName} / ${ex.sec.sectionName} (lines ${ex.start + 1}-${formatted.lastLineNum})`);
    out.push(formatted.text);
  }
  out.push('');
  return out.join('\n');
}

// ---- side-by-side alignment for compare packets ---------------------------

function alignLines(linesA, linesB) {
  const nA = linesA.map((l) => normJp(l[2]));
  const nB = linesB.map((l) => normJp(l[2]));

  const cA = new Map();
  const cB = new Map();
  for (const k of nA) if (k) cA.set(k, (cA.get(k) || 0) + 1);
  for (const k of nB) if (k) cB.set(k, (cB.get(k) || 0) + 1);

  const posB = new Map();
  nB.forEach((k, j) => {
    if (k && cB.get(k) === 1 && cA.get(k) === 1) posB.set(k, j);
  });

  const pairs = [];
  nA.forEach((k, i) => {
    const j = posB.get(k);
    if (j !== undefined) pairs.push([i, j]);
  });

  // Patience LIS on j
  const tails = [];
  const prev = new Array(pairs.length).fill(-1);
  for (let idx = 0; idx < pairs.length; idx++) {
    const j = pairs[idx][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[idx] = tails[lo - 1];
    tails[lo] = idx;
  }
  const anchors = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) anchors.push(pairs[k]);
  anchors.reverse();

  const rows = [];
  const emitGap = (a0, a1, b0, b1) => {
    let i = a0;
    let j = b0;
    while (i < a1 && j < b1) {
      if (nA[i] && nA[i] === nB[j]) {
        rows.push({ a: [linesA[i]], b: [linesB[j]], numA: i + 1 });
        i++;
        j++;
      } else if (i + 1 < a1 && nA[i] && nA[i] + nA[i + 1] === nB[j]) {
        rows.push({ a: [linesA[i], linesA[i + 1]], b: [linesB[j]], numA: i + 1 });
        i += 2;
        j++;
      } else if (j + 1 < b1 && nB[j] && nA[i] === nB[j] + nB[j + 1]) {
        rows.push({ a: [linesA[i]], b: [linesB[j], linesB[j + 1]], numA: i + 1 });
        i++;
        j += 2;
      } else {
        // Positional pair for short gaps, otherwise skip unmatched
        if (a1 - i === b1 - j) {
          rows.push({ a: [linesA[i]], b: [linesB[j]], numA: i + 1 });
          i++;
          j++;
        } else if (a1 - i > b1 - j) {
          rows.push({ a: [linesA[i]], b: [], numA: i + 1 });
          i++;
        } else {
          rows.push({ a: [], b: [linesB[j]], numA: i + 1 });
          j++;
        }
      }
    }
    while (i < a1) {
      rows.push({ a: [linesA[i]], b: [], numA: i + 1 });
      i++;
    }
    while (j < b1) {
      rows.push({ a: [], b: [linesB[j]], numA: i + 1 });
      j++;
    }
  };

  let pa = 0;
  let pb = 0;
  for (const [ai, bi] of anchors) {
    emitGap(pa, ai, pb, bi);
    rows.push({ a: [linesA[ai]], b: [linesB[bi]], numA: ai + 1 });
    pa = ai + 1;
    pb = bi + 1;
  }
  emitGap(pa, linesA.length, pb, linesB.length);
  return rows;
}

function buildComparePacket(entryA, entryB, vn, modelsA, modelsB, loadedA, loadedB, diagA, diagB) {
  const byNameB = new Map();
  const byStemB = new Map();
  for (const s of loadedB.flatSections) {
    const k = s.sectionName.toLowerCase();
    if (!byNameB.has(k)) byNameB.set(k, s);
    const st = sectionStem(s.sectionName);
    if (st) byStemB.set(st, byStemB.has(st) ? null : s);
  }
  const matchB = (secA) => {
    const k = secA.sectionName.toLowerCase();
    if (byNameB.has(k)) return byNameB.get(k);
    const st = byStemB.get(sectionStem(secA.sectionName));
    return st || null;
  };

  // Pick excerpts from A that also exist in B
  const matchedSecsA = loadedA.flatSections.filter((s) => matchB(s));
  const excerpts = pickStratifiedExcerpts(matchedSecsA);

  const labelA = `${entryA.id}${modelsA.length ? ` (${modelsA.join(', ')})` : ''}`;
  const labelB = `${entryB.id}${modelsB.length ? ` (${modelsB.join(', ')})` : ''}`;
  const compareUrl = `${baseUrl}/#script=${encodeURIComponent(entryA.id)}&cmp=${encodeURIComponent(entryB.id)}`;

  const out = [];
  out.push(`# Side-by-Side Translation Compare Packet: ${(vn && vn.t) || entryA.title || entryA.vid}`);
  out.push(`VNDB: ${entryA.vid} (https://vndb.org/${entryA.vid})`);
  out.push(`Translation A: ${labelA} | Releases: ${(entryA.releases || []).join(', ') || 'unlinked'} | Lines: ${fmtNum(loadedA.totalLines)}`);
  out.push(`Translation B: ${labelB} | Releases: ${(entryB.releases || []).join(', ') || 'unlinked'} | Lines: ${fmtNum(loadedB.totalLines)}`);
  out.push(`Side-by-side Reader URL: ${compareUrl}`);
  out.push(`Individual Eval Packets: ${baseUrl}/scripts/${entryA.id}/eval.txt | ${baseUrl}/scripts/${entryB.id}/eval.txt`);
  out.push('');
  out.push('## Whole-Script Diagnostics Comparison');
  out.push(`Metric                              | A (${entryA.id}) | B (${entryB.id})`);
  out.push(`------------------------------------|-----------------|-----------------`);
  out.push(`Total lines                         | ${fmtNum(diagA.total).padEnd(15)} | ${fmtNum(diagB.total)}`);
  out.push(`Missing EN (blank)                  | ${(fmtNum(diagA.blankEn) + ' (' + pct(diagA.blankEn, diagA.total) + ')').padEnd(15)} | ${fmtNum(diagB.blankEn)} (${pct(diagB.blankEn, diagB.total)})`);
  out.push(`Untranslated JP chars in EN         | ${(fmtNum(diagA.jpLeakCount) + ' (' + pct(diagA.jpLeakCount, diagA.total) + ')').padEnd(15)} | ${fmtNum(diagB.jpLeakCount)} (${pct(diagB.jpLeakCount, diagB.total)})`);
  out.push(`Leftover engine tags / placeholders | ${(fmtNum(diagA.tagArtifactCount) + ' (' + pct(diagA.tagArtifactCount, diagA.total) + ')').padEnd(15)} | ${fmtNum(diagB.tagArtifactCount)} (${pct(diagB.tagArtifactCount, diagB.total)})`);
  out.push(`Repetition loops                    | ${fmtNum(diagA.repeatLoopCount).padEnd(15)} | ${fmtNum(diagB.repeatLoopCount)}`);
  out.push(`Length outliers (short/long)        | ${(fmtNum(diagA.shortRatioCount) + '/' + fmtNum(diagA.longRatioCount)).padEnd(15)} | ${fmtNum(diagB.shortRatioCount)}/${fmtNum(diagB.longRatioCount)}`);
  out.push(`Inconsistent speaker names          | ${fmtNum(diagA.inconsistentSpeakers.length).padEnd(15)} | ${fmtNum(diagB.inconsistentSpeakers.length)}`);
  out.push('');
  out.push(`## Aligned Side-by-Side Excerpts (${excerpts.length} passages)`);

  for (let i = 0; i < excerpts.length; i++) {
    const ex = excerpts[i];
    const secB = matchB(ex.sec);
    if (!secB) continue;
    const aligned = alignLines(ex.sec.lines, secB.lines);
    const slice = aligned.filter((row) => row.numA >= ex.start + 1 && row.numA <= ex.end);
    const rowsOut = [];
    let chars = 0;
    let emitted = 0;
    let lastNum = ex.start + 1;
    for (const row of slice) {
      const jp = row.a.map((l) => reflowJp(l[2])).filter(Boolean).join(' ') || row.b.map((l) => reflowJp(l[2])).filter(Boolean).join(' ');
      const enA = row.a.map((l) => reflowEn(l[4])).filter(Boolean).join(' ');
      const enB = row.b.map((l) => reflowEn(l[4])).filter(Boolean).join(' ');
      if (!jp && !enA && !enB) continue;
      const spkJp = oneLine((row.a[0] && row.a[0][1]) || (row.b[0] && row.b[0][1]));
      const spkA = oneLine(row.a[0] && row.a[0][3]);
      const spkB = oneLine(row.b[0] && row.b[0][3]);
      const spkHdr = spkJp || spkA || spkB ? ` ${spkJp || '-'}${spkA || spkB ? ` [A:${spkA || '-'} | B:${spkB || '-'}]` : ''}` : '';
      const block = `[#${row.numA}]${spkHdr}\n  JP: ${jp || '(blank)'}\n  A : ${enA || '(untranslated/missing)'}\n  B : ${enB || '(untranslated/missing)'}`;
      if (emitted >= 8 && chars + block.length > 5200) break;
      rowsOut.push(block);
      chars += block.length + 1;
      emitted++;
      lastNum = row.numA;
    }
    out.push('');
    out.push(`### Excerpt ${i + 1}: ${ex.label} — ${ex.sec.chapterName} / ${ex.sec.sectionName} (A lines ${ex.start + 1}-${lastNum})`);
    out.push(rowsOut.join('\n'));
  }
  out.push('');
  return out.join('\n');
}

// ---- main -----------------------------------------------------------------

const t0 = Date.now();
const indexPath = path.join(scriptsDir, 'index.json');
const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const entries = indexData.scripts || [];
const { vnById, relModels, updatedAt } = loadCatalogModels();

const loadedById = new Map();
const diagById = new Map();
const modelsById = new Map();
const byVid = new Map();

const tsvRows = [
  ['id', 'vid', 'title', 'releases', 'models', 'lines', 'chapters', 'eval_url', 'note'].join('\t'),
];

let evalCount = 0;
let evalBytes = 0;

for (const entry of entries) {
  const vn = vnById.get(entry.vid);
  const models = getScriptModels(entry, relModels);
  modelsById.set(entry.id, models);

  if (entry.url) {
    // External script (not hosted locally)
    tsvRows.push(
      [
        entry.id,
        entry.vid,
        oneLine(entry.title || (vn && vn.t) || entry.id),
        (entry.releases || []).join(','),
        models.join(','),
        entry.lines || '',
        entry.chapters || '',
        entry.url,
        oneLine(entry.source ? `External: ${entry.source}` : entry.note || ''),
      ].join('\t')
    );
    continue;
  }

  const loaded = loadAllSections(entry.id);
  if (!loaded) continue;
  const diag = analyzeScript(loaded.flatSections);
  loadedById.set(entry.id, loaded);
  diagById.set(entry.id, diag);

  if (!byVid.has(entry.vid)) byVid.set(entry.vid, []);
  byVid.get(entry.vid).push(entry);

  const packet = buildSingleEvalPacket(entry, vn, models, loaded, diag);
  const outPath = path.join(scriptsDir, entry.id, 'eval.txt');
  fs.writeFileSync(outPath, packet, 'utf8');
  evalCount++;
  evalBytes += Buffer.byteLength(packet, 'utf8');

  tsvRows.push(
    [
      entry.id,
      entry.vid,
      oneLine(entry.title || (vn && vn.t) || entry.id),
      (entry.releases || []).join(','),
      models.join(','),
      loaded.totalLines,
      loaded.meta.chapters.length,
      `${baseUrl}/scripts/${entry.id}/eval.txt`,
      oneLine(entry.note || ''),
    ].join('\t')
  );
}

// Write compact catalog.tsv
const catalogTsv = tsvRows.join('\n') + '\n';
fs.writeFileSync(path.join(scriptsDir, 'catalog.tsv'), catalogTsv, 'utf8');

// Write side-by-side compare packets for VNs with 2+ local scripts
const compareDir = path.join(scriptsDir, 'compare');
fs.mkdirSync(compareDir, { recursive: true });
const comparePairs = [];
let compareBytes = 0;

for (const [vid, list] of byVid.entries()) {
  if (list.length < 2) continue;
  const vn = vnById.get(vid);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const pkt = buildComparePacket(
        a,
        b,
        vn,
        modelsById.get(a.id) || [],
        modelsById.get(b.id) || [],
        loadedById.get(a.id),
        loadedById.get(b.id),
        diagById.get(a.id),
        diagById.get(b.id)
      );
      const fname = `${a.id}__${b.id}.txt`;
      fs.writeFileSync(path.join(compareDir, fname), pkt, 'utf8');
      compareBytes += Buffer.byteLength(pkt, 'utf8');
      comparePairs.push({
        vid,
        title: (vn && vn.t) || a.title || vid,
        a: a.id,
        b: b.id,
        url: `${baseUrl}/scripts/compare/${fname}`,
      });
    }
  }
}

// Write root llms.txt
const llmsLines = [
  '# VNDB MTL Directory — LLM Agent Guide',
  '',
  `> Static directory of AI/machine-translated visual novels on VNDB with ${evalCount} hosted JP/EN comparison scripts.`,
  updatedAt ? `> Catalog updated: ${updatedAt}` : '',
  '',
  '## Fast, Low-Token Translation Quality Evaluation (Recommended)',
  '',
  'Do NOT fetch `index.html` or raw script chunks first — they are large and unnecessary for quality assessment.',
  'Instead, use the pre-built plain-text eval packets (~15–25 KB, ~4k–6k tokens each):',
  '',
  `1. Find the script ID in the compact TSV catalog (~${(Buffer.byteLength(catalogTsv) / 1024).toFixed(1)} KB):`,
  `   ${baseUrl}/scripts/catalog.tsv`,
  '   Columns: `id`, `vid`, `title`, `releases`, `models`, `lines`, `chapters`, `eval_url`, `note`',
  '2. Fetch that script\'s eval packet (1 HTTP request):',
  `   ${baseUrl}/scripts/<id>/eval.txt`,
  '',
  'Each `eval.txt` contains:',
  '- Metadata (VNDB ID, release IDs, detected AI model(s), line/chapter counts, notes)',
  '- **Whole-script automated diagnostics** computed across 100% of lines (missing EN, untranslated JP leakage, engine tag/placeholder artifacts, repetition loops, length-ratio outliers, and speaker name consistency table)',
  '- **5 contiguous scene excerpts** (~100–120 lines total) sampled across early (~10%), mid (~45%), late (~80%), dense narration/prose, and multi-speaker dialogue',
  '',
  '## Comparing Two Translations of the Same VN',
  '',
  'When a VN has multiple hosted scripts, fetch its pre-aligned side-by-side compare packet (1 HTTP request) for apples-to-apples comparison on identical scenes:',
  '',
  ...comparePairs.map((p) => `- ${p.title} (${p.vid}: \`${p.a}\` vs \`${p.b}\`): ${p.url}`),
  '',
  '## Suggested Evaluation Rubric',
  '',
  'When evaluating a translation from `eval.txt` (or a compare packet), report:',
  '1. **Accuracy & fidelity** — faithfulness to the JP meaning, nuance, idioms, and speaker intent.',
  '2. **Naturalness & readability** — English prose flow, dialogue voice, and character differentiation.',
  '3. **Consistency** — character names, honorifics, tone, and register across early/mid/late excerpts and the speaker table.',
  '4. **Technical health** — cite the whole-script diagnostic counts (missing lines, JP leakage, engine tags, repetition loops).',
  '5. **Verdict** — concise overall assessment and whether it is comfortable to read end-to-end.',
  '',
  '## Deep-Dive Raw Data (Only if Needed)',
  '',
  `- Full script index (JSON): ${baseUrl}/scripts/index.json`,
  `- Per-script chapter/scene map: ${baseUrl}/scripts/<id>/meta.json.gz (gzip-compressed JSON)`,
  `- Individual scene chunks: ${baseUrl}/scripts/<id>/<chunk>.json.gz (gzip-compressed JSON; lines are \`[kind, spkJp, jp, spkEn, en, note]\`)`,
  `- VNDB MTL index (JSON): ${baseUrl}/data/mtl-index.json`,
  '',
].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

const llmsTxt = llmsLines.join('\n') + '\n';
fs.writeFileSync(path.join(siteDir, 'llms.txt'), llmsTxt, 'utf8');

const ms = Date.now() - t0;
console.log(
  `Built ${evalCount} eval packets (${(evalBytes / 1048576).toFixed(2)} MB), ` +
    `${comparePairs.length} compare packets (${(compareBytes / 1024).toFixed(1)} KB), ` +
    `catalog.tsv (${(Buffer.byteLength(catalogTsv) / 1024).toFixed(1)} KB), and llms.txt in ${ms} ms.`
);
