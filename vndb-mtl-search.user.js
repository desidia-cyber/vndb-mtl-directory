// ==UserScript==
// @name         VNDB AI / MTL Translation Search & Filter
// @namespace    https://vndb.org/
// @version      1.2.1
// @description  Search and filter AI / Machine Translated (MTL) visual novels on vndb.org/v, combining with native VNDB filters without hammering VNDB servers.
// @author       Community
// @match        https://vndb.org/v*
// @match        https://query.vndb.org/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      api.vndb.org
// @connect      raw.githubusercontent.com
// @connect      cdn.jsdelivr.net
// @connect      *
// @run-at       document-end
// ==/UserScript==

(() => {
  'use strict';

  const STORAGE_KEY_INDEX = 'vndb_mtl_index_v1';
  const STORAGE_KEY_CONFIG = 'vndb_mtl_config_v1';
  const STORAGE_KEY_STATE = 'vndb_mtl_state_v1';
  const KANA_VN_URL = 'https://api.vndb.org/kana/vn';
  const MAX_IDS_PER_BATCH = 900; // Kana API allows up to 1000 predicates; leave headroom for user filters
  const BATCH_DELAY_MS = 350;    // Polite pacing between Kana API batches
  const PAGE_SIZE = 50;

  const DEFAULT_CONFIG = {
    remoteIndexUrl: '', // Optional: URL to a daily-built mtl-index.json (e.g. GitHub Pages / jsDelivr)
    cacheHours: 24,
    defaultLang: 'en',
  };

  // Language display names (subset of common VNDB languages; falls back to code)
  const LANG_NAMES = {
    en: 'English',
    ru: 'Russian',
    es: 'Spanish',
    'zh-Hans': 'Chinese (simplified)',
    'zh-Hant': 'Chinese (traditional)',
    ko: 'Korean',
    pt: 'Portuguese',
    'pt-br': 'Portuguese (Brazil)',
    fr: 'French',
    de: 'German',
    it: 'Italian',
    vi: 'Vietnamese',
    pl: 'Polish',
    tr: 'Turkish',
    uk: 'Ukrainian',
    id: 'Indonesian',
    th: 'Thai',
    ja: 'Japanese',
  };

  // ---------------------------------------------------------------------------
  // Storage helpers
  // ---------------------------------------------------------------------------
  function loadConfig() {
    try {
      const raw = GM_getValue(STORAGE_KEY_CONFIG, null);
      return raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_CONFIG };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  function saveConfig(cfg) {
    GM_setValue(STORAGE_KEY_CONFIG, JSON.stringify(cfg));
  }

  /**
   * Index format (compact):
   * {
   *   updatedAt: "2026-11-27T00:00:00Z",
   *   source: "query.vndb.org" | "remote" | "file",
   *   byLang: {
   *     "en": {
   *       "v10472": { p: 1, o: 0, u: 1, c: 1, d: 20261120, r: ["r171150"] }
   *       // p=has_patch, o=has_official, u=has_unofficial, c=has_complete, d=latest_rel (YYYYMMDD), r=release IDs
   *     }
   *   }
   * }
   */
  function loadIndex() {
    try {
      const raw = GM_getValue(STORAGE_KEY_INDEX, null);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.byLang !== 'object') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function saveIndex(indexObj) {
    GM_setValue(STORAGE_KEY_INDEX, JSON.stringify(indexObj));
  }

  function mergeIntoIndex(existing, incomingByLang, sourceLabel) {
    const merged = existing && existing.byLang ? { ...existing, byLang: { ...existing.byLang } } : { byLang: {} };
    for (const [lang, entries] of Object.entries(incomingByLang)) {
      merged.byLang[lang] = entries;
    }
    merged.updatedAt = new Date().toISOString();
    merged.source = sourceLabel;
    saveIndex(merged);
    return merged;
  }

  function countIndexStats(indexObj) {
    if (!indexObj || !indexObj.byLang) return { langs: 0, totalPairs: 0, enCount: 0 };
    const langs = Object.keys(indexObj.byLang);
    let totalPairs = 0;
    for (const l of langs) {
      totalPairs += Object.keys(indexObj.byLang[l] || {}).length;
    }
    return {
      langs: langs.length,
      totalPairs,
      enCount: Object.keys(indexObj.byLang.en || {}).length,
    };
  }

  // ---------------------------------------------------------------------------
  // SQL builder for human-initiated query.vndb.org sync
  // ---------------------------------------------------------------------------
  function buildQueryVndbSql(langFilter) {
    const whereLang = langFilter && langFilter !== 'all'
      ? `  AND rt.lang = '${langFilter.replace(/'/g, '')}'\n`
      : '';
    return [
      '-- VNDB MTL Search Userscript Index Query',
      '-- Click "Run", then click "Sync Results to VNDB MTL Filter" above the table.',
      'SELECT',
      '  rv.vid::text AS vid,',
      '  rt.lang::text AS lang,',
      '  BOOL_OR(r.patch)::int AS p,',
      '  BOOL_OR(NOT r.patch)::int AS f,',
      '  BOOL_OR(r.official)::int AS o,',
      '  BOOL_OR(NOT r.official)::int AS u,',
      "  BOOL_OR(rv.rtype = 'complete')::int AS c,",
      '  MAX(CASE WHEN r.released < 99999999 THEN r.released ELSE 0 END) AS d,',
      "  STRING_AGG(DISTINCT r.id::text, ',' ORDER BY r.id::text DESC) AS rids",
      'FROM releases_titles rt',
      'JOIN releases_vn rv ON rv.id = rt.id',
      'JOIN releases r ON r.id = rt.id',
      'WHERE rt.mtl = true',
      whereLang.trimEnd(),
      'GROUP BY rv.vid, rt.lang',
      'ORDER BY d DESC, rv.vid DESC',
    ].filter(Boolean).join('\n');
  }

  function buildQueryVndbUrl(langFilter) {
    const sql = buildQueryVndbSql(langFilter);
    return `https://query.vndb.org/?sql=${encodeURIComponent(sql)}`;
  }

  // ---------------------------------------------------------------------------
  // Parsers for CSV / JSON / query.vndb.org HTML table
  // ---------------------------------------------------------------------------
  function parseRowsToByLang(rows) {
    const byLang = {};
    for (const row of rows) {
      const vid = String(row.vid || '').trim();
      const lang = String(row.lang || '').trim();
      if (!/^v\d+$/.test(vid) || !lang) continue;
      if (!byLang[lang]) byLang[lang] = {};
      const ridsRaw = Array.isArray(row.rids)
        ? row.rids
        : String(row.rids || row.r || '').split(',').map(s => s.trim()).filter(Boolean);
      byLang[lang][vid] = {
        p: toFlag(row.p ?? row.has_patch),
        f: toFlag(row.f ?? row.has_full ?? (toFlag(row.p ?? row.has_patch) ? 0 : 1)),
        o: toFlag(row.o ?? row.has_official),
        u: toFlag(row.u ?? row.has_unofficial),
        c: toFlag(row.c ?? row.has_complete),
        d: Number(row.d ?? row.latest_rel ?? 0) || 0,
        r: ridsRaw.slice(0, 8),
      };
    }
    return byLang;
  }

  function toFlag(v) {
    if (v === true || v === 1 || v === '1' || v === 't' || v === 'true') return 1;
    return 0;
  }

  function parseCsvText(csvText) {
    const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
    if (lines.length < 2) throw new Error('CSV has no data rows.');
    const headers = splitCsvLine(lines[0]).map(h => h.trim().toLowerCase());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]);
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
      rows.push(obj);
    }
    return parseRowsToByLang(rows);
  }

  function splitCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function parseImportedJson(text) {
    const data = JSON.parse(text);
    // Format 1: already our compact index format { byLang: { en: { v123: ... } } }
    if (data && typeof data.byLang === 'object') {
      return data.byLang;
    }
    // Format 2: array of row objects from query.vndb.org JSON export
    if (Array.isArray(data)) {
      return parseRowsToByLang(data);
    }
    throw new Error('Unrecognized JSON format. Expected mtl-index.json or an array of rows.');
  }

  // ---------------------------------------------------------------------------
  // MODE A: Running on query.vndb.org — Human 1-click Sync Helper
  // ---------------------------------------------------------------------------
  if (location.hostname === 'query.vndb.org') {
    initQueryVndbHelper();
    return;
  }

  function initQueryVndbHelper() {
    const main = document.querySelector('main.query');
    if (!main) return;

    // Look for a rendered SQL results table with `vid` and `lang` columns
    const table = main.querySelector('table');
    if (!table) return;

    const headerCells = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
    const headers = headerCells.map(th => th.textContent.trim().toLowerCase());
    if (!headers.includes('vid') || !headers.includes('lang')) return;

    const bar = document.createElement('div');
    bar.style.cssText = [
      'margin: 10px 0',
      'padding: 10px 14px',
      'background: #1a2a3a',
      'border: 1px solid #4a7aaa',
      'border-radius: 4px',
      'color: #e8f0f8',
      'display: flex',
      'align-items: center',
      'gap: 12px',
      'flex-wrap: wrap',
      'font-size: 13px',
    ].join(';');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Sync Results to VNDB MTL Filter';
    btn.style.cssText = 'padding: 6px 12px; background: #2e6da4; color: #fff; border: 1px solid #4a90d9; border-radius: 3px; cursor: pointer; font-weight: bold;';

    const status = document.createElement('span');
    status.textContent = 'Detected MTL index columns (vid, lang). Click to save locally for vndb.org/v (zero extra requests).';

    const backLink = document.createElement('a');
    backLink.href = 'https://vndb.org/v';
    backLink.textContent = 'Go to vndb.org/v →';
    backLink.style.cssText = 'color: #8cc4ff; margin-left: auto; display: none;';

    btn.addEventListener('click', () => {
      const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
      const dataRows = bodyRows.length ? bodyRows : Array.from(table.querySelectorAll('tr')).slice(1);
      const parsedRows = dataRows.map(tr => {
        const tds = Array.from(tr.querySelectorAll('td'));
        const obj = {};
        headers.forEach((h, i) => {
          obj[h] = tds[i] ? tds[i].textContent.trim() : '';
        });
        return obj;
      });
      const byLang = parseRowsToByLang(parsedRows);
      const langKeys = Object.keys(byLang);
      const total = langKeys.reduce((acc, l) => acc + Object.keys(byLang[l]).length, 0);
      if (total === 0) {
        status.textContent = 'No valid (vid, lang) rows found in the table.';
        return;
      }
      mergeIntoIndex(loadIndex(), byLang, 'query.vndb.org');
      status.textContent = `Synced ${total.toLocaleString()} VN-language MTL entries (${langKeys.join(', ')})!`;
      backLink.style.display = 'inline';
    });

    bar.append(btn, status, backLink);
    table.parentNode.insertBefore(bar, table);
  }

  // ---------------------------------------------------------------------------
  // MODE B: Running on https://vndb.org/v*
  // ---------------------------------------------------------------------------
  if (!/^\/v\/?$/.test(location.pathname)) return;

  // State
  let mtlIndex = loadIndex();
  let config = loadConfig();
  let originalBrowseHtml = null;
  let originalNavTopHtml = null;
  let originalNavBottomHtml = null;
  let originalCountText = null;
  let activeResultsCache = null; // { cacheKey, vns, totalCount, mode, lang }
  let isFetching = false;

  const uiState = loadUiState();

  function loadUiState() {
    const defaults = {
      mode: 'off',       // 'off' | 'only' | 'mtl_only' | 'include'
      lang: config.defaultLang || 'en',
      relType: 'any',    // 'any' | 'patch' | 'full' | 'unofficial' | 'official' | 'complete'
      sort: 'rating',    // 'rating' | 'votecount' | 'released' | 'mtl_date' | 'title'
      reverse: true,
      page: 1,
    };
    try {
      const raw = GM_getValue(STORAGE_KEY_STATE, null);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return { ...defaults, ...parsed, page: 1 };
    } catch {
      return defaults;
    }
  }

  function saveUiState() {
    GM_setValue(STORAGE_KEY_STATE, JSON.stringify({
      mode: uiState.mode,
      lang: uiState.lang,
      relType: uiState.relType,
      sort: uiState.sort,
      reverse: uiState.reverse,
    }));
  }

  function getLoggedInUserId() {
    try {
      const pv = document.getElementById('pagevars');
      if (pv) {
        const parsed = JSON.parse(pv.textContent || '{}');
        const uid = parsed?.widget?.AdvSearch?.[0]?.[1]?.uid;
        if (uid) return String(uid);
      }
    } catch {}
    const profileLink = document.querySelector('nav article a[href^="/u"]');
    const m = profileLink?.getAttribute('href')?.match(/^\/(u\d+)/);
    return m ? m[1] : null;
  }

  initVndbPage();

  function initVndbPage() {
    const form = document.querySelector('main form[action="/v"]');
    if (!form) return;

    const searchArticle = form.querySelector('article');
    if (!searchArticle) return;

    // Snapshot native results so turning mode back to "Off" restores instantly
    const browseArticle = form.querySelector('article.browse.vnbrowse');
    const navs = form.querySelectorAll(':scope > nav');
    if (browseArticle) originalBrowseHtml = browseArticle.innerHTML;
    if (navs[0]) originalNavTopHtml = navs[0].innerHTML;
    if (navs[1]) originalNavBottomHtml = navs[1].innerHTML;

    const countP = searchArticle.querySelector('p.center');
    if (countP) originalCountText = countP.innerHTML;

    injectStyles();
    const panel = buildControlPanel();
    const submitRow = searchArticle.querySelector('p.center');
    if (submitRow) {
      searchArticle.insertBefore(panel, submitRow);
    } else {
      searchArticle.appendChild(panel);
    }

    // Check if URL hash/params specify an active MTL mode (e.g. #mtl=only&mlang=en)
    restoreStateFromHash();
    refreshPanelUi();

    // Auto-refresh remote index if configured and stale
    maybeAutoFetchRemoteIndex();

    if (uiState.mode !== 'off') {
      runMtlSearch();
    }
  }

  function injectStyles() {
    const style = document.createElement('style');
    // Colours come from the CSS variables every VNDB skin defines on <html>
    // (--maintext, --link, --border, --secbg, ...), so the panel follows
    // whichever skin the user picked. Fallbacks match the default skin.
    style.textContent = `
      .mtl-panel {
        margin: 10px 0 6px;
        padding: 10px 12px;
        border: 1px solid var(--border, #258);
        background: var(--boxbg, rgba(7, 28, 48, 0.74));
        color: var(--maintext, #ddd);
        border-radius: 3px;
        font-size: 12px;
      }
      .mtl-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 12px;
      }
      .mtl-row + .mtl-row {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px dashed var(--border, #258);
      }
      .mtl-title {
        font-weight: bold;
        letter-spacing: 0.2px;
        color: var(--boxtitle, #258);
      }
      .mtl-panel strong {
        color: var(--alttitle, inherit);
      }
      .mtl-panel label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        cursor: pointer;
      }
      .mtl-panel select, .mtl-panel input[type="text"], .mtl-panel button {
        font-size: 12px;
        padding: 2px 6px;
      }
      .mtl-panel select option {
        background: var(--secbg, #0d2741);
        color: var(--maintext, #ddd);
      }
      .mtl-btn {
        cursor: pointer;
        border: 1px solid var(--secborder, #35a);
        background: var(--boxbg, rgba(7, 28, 48, 0.74));
        color: var(--maintext, #ddd);
        border-radius: 2px;
        padding: 3px 8px !important;
      }
      .mtl-btn:hover, .mtl-btn:focus {
        background: var(--secbg, #0d2741);
      }
      .mtl-btn-primary {
        font-weight: bold;
        border-color: var(--link, #7bd);
        color: var(--link, #7bd);
      }
      .mtl-badge {
        display: inline-block;
        font-size: 10px;
        font-weight: bold;
        padding: 0 4px;
        margin-left: 4px;
        border-radius: 2px;
        background: #6b3fa0;
        color: #fff;
        vertical-align: middle;
        text-decoration: none;
      }
      .mtl-badge-only {
        background: #9c4a1a;
      }
      .mtl-rel-links {
        font-size: 11px;
        opacity: 0.85;
        margin-left: 6px;
      }
      .mtl-status {
        font-size: 11px;
        opacity: 0.9;
      }
      .mtl-status.err {
        color: var(--standout, #e44);
      }
      .mtl-drawer {
        display: none;
        margin-top: 8px;
        padding: 8px 10px;
        background: var(--secbg, #0d2741);
        border: 1px solid var(--secborder, #35a);
        border-radius: 2px;
      }
      .mtl-drawer.open {
        display: block;
      }
      /* Space between the icon columns so "Platforms" and "Human Langs" don't run together */
      .mtl-results td.tc_plat, .mtl-results td.tc_lang {
        padding-left: 10px;
        padding-right: 10px;
      }
      .mtl-pager-btn {
        cursor: pointer;
        background: none;
        border: none;
        color: var(--link, inherit);
        padding: 0 6px;
        font: inherit;
      }
      .mtl-pager-btn.active {
        font-weight: bold;
        text-decoration: underline;
        color: var(--maintext, inherit);
      }
    `;
    document.head.appendChild(style);
  }

  function buildControlPanel() {
    const box = document.createElement('div');
    box.className = 'mtl-panel';
    box.id = 'vndb-mtl-panel';

    box.innerHTML = `
      <div class="mtl-row">
        <span class="mtl-title">AI / MTL Search:</span>
        <label>Mode:
          <select id="mtl-mode">
            <option value="off">Off (Native VNDB)</option>
            <option value="only">Only MTL releases</option>
            <option value="mtl_only">MTL-Only (No human TL in lang)</option>
            <option value="include">Include MTL (Human + MTL merged)</option>
          </select>
        </label>
        <label>MTL Lang:
          <select id="mtl-lang"></select>
        </label>
        <label>Release:
          <select id="mtl-reltype">
            <option value="any">Any MTL</option>
            <option value="complete">Complete only</option>
            <option value="patch">Patch only</option>
            <option value="full">Full release only</option>
            <option value="unofficial">Unofficial only</option>
            <option value="official">Official MTL only</option>
          </select>
        </label>
        <label>Sort:
          <select id="mtl-sort">
            <option value="rating">Bayesian rating</option>
            <option value="votecount">Number of votes</option>
            <option value="released">VN release date</option>
            <option value="mtl_date">Latest MTL date</option>
            <option value="title">Title</option>
          </select>
        </label>
        <label title="Descending / Ascending">
          <input type="checkbox" id="mtl-desc" checked /> Desc
        </label>
        <button type="button" id="mtl-apply" class="mtl-btn mtl-btn-primary">Apply MTL Filter</button>
        <button type="button" id="mtl-toggle-sync" class="mtl-btn">Index &amp; Sync ▾</button>
      </div>
      <div class="mtl-row">
        <span id="mtl-status" class="mtl-status"></span>
      </div>
      <div id="mtl-drawer" class="mtl-drawer">
        <div class="mtl-row">
          <strong>Option 1 — Human 1-Click Sync via query.vndb.org (No server needed):</strong>
          <select id="mtl-sync-lang">
            <option value="en">English (en)</option>
            <option value="ru">Russian (ru)</option>
            <option value="es">Spanish (es)</option>
            <option value="zh-Hans">Chinese Simplified (zh-Hans)</option>
            <option value="ko">Korean (ko)</option>
            <option value="all">All languages (up to 10k rows)</option>
          </select>
          <button type="button" id="mtl-open-query" class="mtl-btn mtl-btn-primary">Open query.vndb.org ↗</button>
          <span class="mtl-status">Click "Run" on query.vndb.org, then click "Sync Results to VNDB MTL Filter".</span>
        </div>
        <div class="mtl-row">
          <strong>Option 2 — Remote Daily Index JSON (1 dump/day via GitHub Pages / jsDelivr):</strong>
          <input type="text" id="mtl-remote-url" placeholder="https://.../mtl-index.json" style="width: 320px;" />
          <button type="button" id="mtl-fetch-remote" class="mtl-btn">Save &amp; Fetch Now</button>
        </div>
        <div class="mtl-row">
          <strong>Option 3 — Import Local File (CSV from query.vndb.org or mtl-index.json):</strong>
          <input type="file" id="mtl-file-input" accept=".json,.csv,text/csv,application/json" />
          <button type="button" id="mtl-clear-index" class="mtl-btn" style="margin-left:auto;">Clear Local Cache</button>
        </div>
      </div>
    `;

    // Wire events
    const $mode = box.querySelector('#mtl-mode');
    const $lang = box.querySelector('#mtl-lang');
    const $relType = box.querySelector('#mtl-reltype');
    const $sort = box.querySelector('#mtl-sort');
    const $desc = box.querySelector('#mtl-desc');
    const $apply = box.querySelector('#mtl-apply');
    const $toggleSync = box.querySelector('#mtl-toggle-sync');
    const $drawer = box.querySelector('#mtl-drawer');
    const $openQuery = box.querySelector('#mtl-open-query');
    const $syncLang = box.querySelector('#mtl-sync-lang');
    const $remoteUrl = box.querySelector('#mtl-remote-url');
    const $fetchRemote = box.querySelector('#mtl-fetch-remote');
    const $fileInput = box.querySelector('#mtl-file-input');
    const $clearIndex = box.querySelector('#mtl-clear-index');

    $remoteUrl.value = config.remoteIndexUrl || '';

    $toggleSync.addEventListener('click', () => {
      $drawer.classList.toggle('open');
    });

    $openQuery.addEventListener('click', () => {
      const url = buildQueryVndbUrl($syncLang.value);
      window.open(url, '_blank', 'noopener');
    });

    $fetchRemote.addEventListener('click', async () => {
      const url = $remoteUrl.value.trim();
      config.remoteIndexUrl = url;
      saveConfig(config);
      if (!url) {
        setStatus('Cleared remote index URL.');
        return;
      }
      await fetchRemoteIndex(url);
    });

    $fileInput.addEventListener('change', async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const byLang = file.name.toLowerCase().endsWith('.csv')
          ? parseCsvText(text)
          : parseImportedJson(text);
        mtlIndex = mergeIntoIndex(mtlIndex, byLang, `file:${file.name}`);
        activeResultsCache = null;
        refreshPanelUi();
        setStatus(`Imported ${file.name} successfully!`);
      } catch (err) {
        setStatus(`Import failed: ${err.message}`, true);
      }
    });

    $clearIndex.addEventListener('click', () => {
      GM_deleteValue(STORAGE_KEY_INDEX);
      mtlIndex = null;
      activeResultsCache = null;
      refreshPanelUi();
      setStatus('Cleared local MTL index.');
    });

    const onControlChange = () => {
      uiState.mode = $mode.value;
      uiState.lang = $lang.value || 'en';
      uiState.relType = $relType.value;
      uiState.sort = $sort.value;
      uiState.reverse = $desc.checked;
      uiState.page = 1;
      saveUiState();
      syncHashFromState();
      if (uiState.mode === 'off') {
        restoreNativeResults();
      } else {
        runMtlSearch();
      }
    };

    $apply.addEventListener('click', onControlChange);
    $mode.addEventListener('change', onControlChange);
    $lang.addEventListener('change', () => {
      uiState.lang = $lang.value || 'en';
      saveUiState();
      if (uiState.mode !== 'off') onControlChange();
    });
    $relType.addEventListener('change', () => {
      uiState.relType = $relType.value;
      saveUiState();
      if (uiState.mode !== 'off') onControlChange();
    });
    $sort.addEventListener('change', () => {
      uiState.sort = $sort.value;
      uiState.reverse = $desc.checked;
      uiState.page = 1;
      saveUiState();
      if (uiState.mode !== 'off' && activeResultsCache) {
        renderCurrentPage();
      }
    });
    $desc.addEventListener('change', () => {
      uiState.reverse = $desc.checked;
      uiState.page = 1;
      saveUiState();
      if (uiState.mode !== 'off' && activeResultsCache) {
        renderCurrentPage();
      }
    });

    return box;
  }

  function refreshPanelUi() {
    const panel = document.getElementById('vndb-mtl-panel');
    if (!panel) return;

    const $lang = panel.querySelector('#mtl-lang');
    const prevLang = uiState.lang || 'en';
    const langs = mtlIndex && mtlIndex.byLang ? Object.keys(mtlIndex.byLang).sort() : ['en'];
    if (!langs.includes('en')) langs.unshift('en');

    $lang.innerHTML = '';
    for (const code of langs) {
      const count = mtlIndex?.byLang?.[code] ? Object.keys(mtlIndex.byLang[code]).length : 0;
      const opt = document.createElement('option');
      opt.value = code;
      const label = LANG_NAMES[code] ? `${LANG_NAMES[code]} (${code})` : code;
      opt.textContent = count ? `${label} — ${count.toLocaleString()}` : label;
      $lang.appendChild(opt);
    }
    $lang.value = langs.includes(prevLang) ? prevLang : langs[0];
    uiState.lang = $lang.value;

    panel.querySelector('#mtl-mode').value = uiState.mode;
    panel.querySelector('#mtl-reltype').value = uiState.relType;
    panel.querySelector('#mtl-sort').value = uiState.sort;
    panel.querySelector('#mtl-desc').checked = uiState.reverse;

    const stats = countIndexStats(mtlIndex);
    if (!mtlIndex || stats.totalPairs === 0) {
      setStatus('No local MTL index yet. Click "Index & Sync ▾" to sync in 1 click from query.vndb.org or set a daily JSON URL.');
    } else {
      const ago = formatRelativeTime(mtlIndex.updatedAt);
      setStatus(`Index loaded: ${stats.totalPairs.toLocaleString()} VN-lang MTL entries across ${stats.langs} lang(s) (updated ${ago} via ${mtlIndex.source}).`);
    }
  }

  function setStatus(msg, isError = false) {
    const el = document.getElementById('mtl-status');
    if (!el) return;
    el.textContent = msg;
    el.className = isError ? 'mtl-status err' : 'mtl-status';
  }

  function formatRelativeTime(iso) {
    if (!iso) return 'unknown';
    const diffMs = Date.now() - Date.parse(iso);
    if (isNaN(diffMs)) return iso;
    const mins = Math.floor(diffMs / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 48) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  function restoreStateFromHash() {
    if (!location.hash.startsWith('#mtl=')) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const m = params.get('mtl');
    if (['off', 'only', 'mtl_only', 'include'].includes(m)) uiState.mode = m;
    if (params.get('mlang')) uiState.lang = params.get('mlang');
    if (params.get('mrel')) uiState.relType = params.get('mrel');
    if (params.get('msort')) uiState.sort = params.get('msort');
    if (params.get('mdesc') !== null) uiState.reverse = params.get('mdesc') !== '0';
  }

  function syncHashFromState() {
    if (uiState.mode === 'off') {
      if (location.hash.startsWith('#mtl=')) {
        history.replaceState(null, '', location.pathname + location.search);
      }
      return;
    }
    const p = new URLSearchParams();
    p.set('mtl', uiState.mode);
    p.set('mlang', uiState.lang);
    if (uiState.relType !== 'any') p.set('mrel', uiState.relType);
    p.set('msort', uiState.sort);
    p.set('mdesc', uiState.reverse ? '1' : '0');
    history.replaceState(null, '', `${location.pathname}${location.search}#${p.toString()}`);
  }

  // ---------------------------------------------------------------------------
  // Remote daily index fetcher (optional, cached 24h)
  // ---------------------------------------------------------------------------
  async function maybeAutoFetchRemoteIndex() {
    if (!config.remoteIndexUrl) return;
    const updatedMs = mtlIndex?.updatedAt ? Date.parse(mtlIndex.updatedAt) : 0;
    const maxAgeMs = (config.cacheHours || 24) * 3600 * 1000;
    if (!updatedMs || Date.now() - updatedMs > maxAgeMs) {
      await fetchRemoteIndex(config.remoteIndexUrl);
    }
  }

  function fetchRemoteIndex(url) {
    return new Promise((resolve) => {
      setStatus(`Fetching daily MTL index from ${url}...`);
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        onload: (res) => {
          if (res.status < 200 || res.status >= 300) {
            setStatus(`Remote index fetch failed (HTTP ${res.status}).`, true);
            resolve(false);
            return;
          }
          try {
            const byLang = parseImportedJson(res.responseText);
            mtlIndex = mergeIntoIndex(null, byLang, 'remote');
            activeResultsCache = null;
            refreshPanelUi();
            resolve(true);
          } catch (err) {
            setStatus(`Remote index parse error: ${err.message}`, true);
            resolve(false);
          }
        },
        onerror: () => {
          setStatus('Network error while fetching remote MTL index.', true);
          resolve(false);
        },
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Kana API helpers (polite, batched, CORS-native)
  // ---------------------------------------------------------------------------
  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function kanaPost(payload) {
    const uid = getLoggedInUserId();
    const bodyObj = uid && !payload.user ? { ...payload, user: uid } : payload;
    const bodyStr = JSON.stringify(bodyObj);

    // Prefer GM_xmlhttpRequest so VNDB cookies are sent cleanly without CORS credential limits
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: 'POST',
          url: KANA_VN_URL,
          headers: { 'Content-Type': 'application/json' },
          data: bodyStr,
          onload: (res) => {
            if (res.status < 200 || res.status >= 300) {
              reject(new Error(`Kana API ${res.status}: ${(res.responseText || '').slice(0, 160)}`));
              return;
            }
            try {
              resolve(JSON.parse(res.responseText));
            } catch (e) {
              reject(e);
            }
          },
          onerror: () => reject(new Error('Network error contacting Kana API')),
        });
      });
    }

    return fetch(KANA_VN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bodyStr,
    }).then(async (res) => {
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Kana API ${res.status}: ${txt.slice(0, 160)}`);
      }
      return res.json();
    });
  }

  /**
   * Read the user's current native VNDB search query (`q=`, `f=`, `ch=`) from URL/form
   * and convert `f=` into a normalized Kana JSON filter AST.
   */
  async function getNativeFilterAst() {
    const urlParams = new URLSearchParams(location.search);
    const fInput = document.querySelector('main form[action="/v"] input[name="f"]');
    const fParam = (fInput?.value || urlParams.get('f') || '').trim();
    const qParam = (document.querySelector('input#q')?.value ?? urlParams.get('q') ?? '').trim();

    const parts = [];
    if (fParam) {
      const normRes = await kanaPost({
        filters: fParam,
        fields: 'id',
        results: 1,
        normalized_filters: true,
      });
      if (normRes.normalized_filters && normRes.normalized_filters.length) {
        parts.push(normRes.normalized_filters);
      }
    }
    if (qParam) {
      parts.push(['search', '=', qParam]);
    }
    if (parts.length === 0) return null;
    if (parts.length === 1) return parts[0];
    return ['and', ...parts];
  }

  /**
   * Recursively strip `["lang", "=", targetLang]` from a normalized Kana filter AST
   * so that MTL VNs (which VNDB hides from `lang = en`) aren't filtered out!
   */
  function stripLangPredicate(ast, targetLang) {
    if (!Array.isArray(ast) || ast.length === 0) return ast;
    const head = ast[0];
    if (head === 'lang' && ast[1] === '=' && ast[2] === targetLang) {
      return null;
    }
    if (head === 'and' || head === 'or') {
      const kids = ast.slice(1).map(c => stripLangPredicate(c, targetLang)).filter(Boolean);
      if (kids.length === 0) return null;
      if (kids.length === 1) return kids[0];
      return [head, ...kids];
    }
    return ast;
  }

  function getFilteredMtlMap(lang, relType) {
    const langMap = mtlIndex?.byLang?.[lang];
    if (!langMap) return {};
    const out = {};
    for (const [vid, meta] of Object.entries(langMap)) {
      if (relType === 'patch' && !meta.p) continue;
      if (relType === 'full' && !meta.f) continue;
      if (relType === 'unofficial' && !meta.u) continue;
      if (relType === 'official' && !meta.o) continue;
      if (relType === 'complete' && !meta.c) continue;
      out[vid] = meta;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Core Search Orchestrator
  // ---------------------------------------------------------------------------
  async function runMtlSearch() {
    if (isFetching) return;
    if (!mtlIndex || !mtlIndex.byLang || !mtlIndex.byLang[uiState.lang]) {
      setStatus(`No MTL index entries for "${uiState.lang}". Open "Index & Sync ▾" to sync first.`, true);
      document.getElementById('mtl-drawer')?.classList.add('open');
      return;
    }

    const mtlMap = getFilteredMtlMap(uiState.lang, uiState.relType);
    const mtlVids = Object.keys(mtlMap);
    if (mtlVids.length === 0) {
      setStatus(`0 MTL VNs match release filter "${uiState.relType}" in "${uiState.lang}".`);
      renderVnsTable([], 0);
      return;
    }

    const cacheKey = JSON.stringify({
      search: location.search,
      f: document.querySelector('main form[action="/v"] input[name="f"]')?.value || '',
      q: document.querySelector('input#q')?.value || '',
      mode: uiState.mode,
      lang: uiState.lang,
      relType: uiState.relType,
      updatedAt: mtlIndex.updatedAt,
    });

    if (activeResultsCache && activeResultsCache.cacheKey === cacheKey) {
      renderCurrentPage();
      return;
    }

    isFetching = true;
    try {
      setStatus('Reading active VNDB filters...');
      const nativeAst = await getNativeFilterAst();
      const mtlBaseAst = nativeAst ? stripLangPredicate(nativeAst, uiState.lang) : null;

      const fields = 'id,title,alttitle,released,rating,votecount,languages,platforms,length_minutes';
      const byId = new Map();

      // 1. Query Kana API in polite batches of up to 900 MTL VN IDs
      const batches = [];
      for (let i = 0; i < mtlVids.length; i += MAX_IDS_PER_BATCH) {
        batches.push(mtlVids.slice(i, i + MAX_IDS_PER_BATCH));
      }

      for (let b = 0; b < batches.length; b++) {
        setStatus(`Querying Kana API for MTL VNs (batch ${b + 1}/${batches.length}, ${mtlVids.length.toLocaleString()} candidates)...`);
        const idOr = batches[b].length === 1
          ? ['id', '=', batches[b][0]]
          : ['or', ...batches[b].map(id => ['id', '=', id])];
        const filter = mtlBaseAst ? ['and', mtlBaseAst, idOr] : idOr;

        // Paginate inside this batch (up to 100/page)
        let page = 1;
        while (true) {
          const data = await kanaPost({
            filters: filter,
            fields,
            sort: 'rating',
            reverse: true,
            results: 100,
            page,
          });
          for (const vn of data.results || []) {
            const hasHumanInLang = Array.isArray(vn.languages) && vn.languages.includes(uiState.lang);
            if (uiState.mode === 'mtl_only' && hasHumanInLang) continue;
            vn._mtl = mtlMap[vn.id];
            vn._mtlOnly = !hasHumanInLang;
            byId.set(vn.id, vn);
          }
          if (!data.more || page >= 10) break;
          page++;
          await sleep(BATCH_DELAY_MS);
        }
        if (b < batches.length - 1) await sleep(BATCH_DELAY_MS);
      }

      // 2. If mode === 'include', also fetch top human-translated VNs matching nativeAst (capped politely at 5 pages = 500 VNs)
      if (uiState.mode === 'include') {
        const humanFilter = nativeAst || ['lang', '=', uiState.lang];
        setStatus('Merging human-translated results from Kana API...');
        let page = 1;
        while (page <= 5) {
          const data = await kanaPost({
            filters: humanFilter,
            fields,
            sort: uiState.sort === 'mtl_date' ? 'rating' : uiState.sort,
            reverse: uiState.reverse,
            results: 100,
            page,
          });
          for (const vn of data.results || []) {
            if (!byId.has(vn.id)) {
              vn._mtl = mtlMap[vn.id] || null;
              vn._mtlOnly = false;
              byId.set(vn.id, vn);
            }
          }
          if (!data.more) break;
          page++;
          await sleep(BATCH_DELAY_MS);
        }
      }

      const vns = Array.from(byId.values());
      activeResultsCache = {
        cacheKey,
        vns,
        totalCount: vns.length,
        mode: uiState.mode,
        lang: uiState.lang,
      };
      uiState.page = 1;
      renderCurrentPage();
    } catch (err) {
      setStatus(`Error: ${err.message}`, true);
    } finally {
      isFetching = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Sorting, Pagination & Native VNDB Table Rendering
  // ---------------------------------------------------------------------------
  function sortVns(vns) {
    const dir = uiState.reverse ? -1 : 1;
    const key = uiState.sort;
    return [...vns].sort((a, b) => {
      if (key === 'title') {
        return dir * String(a.title || '').localeCompare(String(b.title || ''));
      }
      if (key === 'released') {
        return dir * String(a.released || '').localeCompare(String(b.released || ''));
      }
      if (key === 'mtl_date') {
        return dir * ((a._mtl?.d || 0) - (b._mtl?.d || 0));
      }
      if (key === 'votecount') {
        return dir * ((a.votecount || 0) - (b.votecount || 0));
      }
      // default: rating
      return dir * ((a.rating || 0) - (b.rating || 0));
    });
  }

  function renderCurrentPage() {
    if (!activeResultsCache) return;
    const sorted = sortVns(activeResultsCache.vns);
    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    uiState.page = Math.min(Math.max(1, uiState.page), totalPages);
    const start = (uiState.page - 1) * PAGE_SIZE;
    const slice = sorted.slice(start, start + PAGE_SIZE);

    renderVnsTable(slice, total);
    renderPagers(totalPages);

    const modeLabel = {
      only: 'MTL only',
      mtl_only: 'MTL-only (no human TL)',
      include: 'Human + MTL merged',
    }[uiState.mode] || uiState.mode;
    setStatus(`Showing ${slice.length} of ${total.toLocaleString()} VNs (${modeLabel}, lang=${uiState.lang}, page ${uiState.page}/${totalPages}).`);
  }

  function renderVnsTable(vns, total) {
    const form = document.querySelector('main form[action="/v"]');
    if (!form) return;
    const browseArticle = form.querySelector('article.browse.vnbrowse');
    if (!browseArticle) return;

    const countP = form.querySelector('article p.center');
    if (countP) {
      countP.innerHTML = `<input type="submit" value="Search" /> <strong>${total.toLocaleString()} MTL-filtered results</strong>`;
    }

    if (vns.length === 0) {
      browseArticle.innerHTML = `<p class="center" style="padding:18px;">No matching visual novels found.</p>`;
      return;
    }

    const rowsHtml = vns.map(vn => {
      const plats = (vn.platforms || []).map(p =>
        `<abbr class="icon-plat-${escapeHtml(p)}" title="${escapeHtml(p)}"></abbr>`
      ).join('');

      const langsSet = new Set(vn.languages || []);
      const langsHtml = Array.from(langsSet).map(l =>
        `<abbr class="icon-lang-${escapeHtml(l)}" title="${escapeHtml(LANG_NAMES[l] || l)}"></abbr>`
      ).join('');

      let mtlBadge = '';
      if (vn._mtl) {
        const badgeClass = vn._mtlOnly ? 'mtl-badge mtl-badge-only' : 'mtl-badge';
        const rids = (vn._mtl.r || []).slice(0, 3);
        const relLinks = rids.map(r => `<a href="/${escapeHtml(r)}" title="MTL Release ${escapeHtml(r)}">${escapeHtml(r)}</a>`).join(' ');
        const mtlDate = formatCompactDate(vn._mtl.d);
        const badgeTitle = vn._mtlOnly
          ? `MTL-only in ${uiState.lang} (no human translation on VNDB)${mtlDate ? ` · latest ${mtlDate}` : ''}`
          : `Has ${uiState.lang} MTL release${mtlDate ? ` · latest ${mtlDate}` : ''}`;
        mtlBadge = `<span class="${badgeClass}" title="${escapeHtml(badgeTitle)}">${escapeHtml(uiState.lang.toUpperCase())} MTL</span>`
          + (relLinks ? `<span class="mtl-rel-links">[${relLinks}]</span>` : '');
      }

      const ratingHtml = vn.rating
        ? `${(vn.rating / 10).toFixed(2)}<small> (${vn.votecount || 0})</small>`
        : '-';

      return `
        <tr>
          <td class="tc_title">
            <a href="/${escapeHtml(vn.id)}" title="${escapeHtml(vn.alttitle || vn.title)}">${escapeHtml(vn.title)}</a>
            ${mtlBadge}
          </td>
          <td class="tc_plat">${plats}</td>
          <td class="tc_lang">${langsHtml}</td>
          <td class="tc_rel">${escapeHtml(vn.released || 'TBA')}</td>
          <td class="tc_rating">${ratingHtml}</td>
        </tr>
      `;
    }).join('');

    browseArticle.innerHTML = `
      <table class="stripe mtl-results">
        <thead>
          <tr>
            <td class="tc_title">Title</td>
            <td class="tc_plat">Platforms</td>
            <td class="tc_lang">Human Langs</td>
            <td class="tc_rel">Released</td>
            <td class="tc_rating">Rating</td>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  function renderPagers(totalPages) {
    const form = document.querySelector('main form[action="/v"]');
    if (!form) return;
    const navs = form.querySelectorAll(':scope > nav');

    const buildMenu = () => {
      const menu = document.createElement('menu');
      menu.className = 'browsetabs';

      const addBtn = (label, pageNum, isActive = false) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isActive ? 'mtl-pager-btn active' : 'mtl-pager-btn';
        btn.textContent = label;
        btn.addEventListener('click', () => {
          uiState.page = pageNum;
          renderCurrentPage();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        li.appendChild(btn);
        menu.appendChild(li);
      };

      if (uiState.page > 1) addBtn('‹ prev', uiState.page - 1);
      const start = Math.max(1, uiState.page - 3);
      const end = Math.min(totalPages, uiState.page + 3);
      if (start > 1) addBtn('1', 1, uiState.page === 1);
      for (let p = start; p <= end; p++) {
        addBtn(String(p), p, p === uiState.page);
      }
      if (end < totalPages) addBtn(String(totalPages), totalPages, uiState.page === totalPages);
      if (uiState.page < totalPages) addBtn('next ›', uiState.page + 1);
      return menu;
    };

    navs.forEach(nav => {
      nav.innerHTML = '';
      nav.appendChild(buildMenu());
    });
  }

  function restoreNativeResults() {
    const form = document.querySelector('main form[action="/v"]');
    if (!form) return;
    const browseArticle = form.querySelector('article.browse.vnbrowse');
    const navs = form.querySelectorAll(':scope > nav');
    const countP = form.querySelector('article p.center');
    if (browseArticle && originalBrowseHtml !== null) browseArticle.innerHTML = originalBrowseHtml;
    if (navs[0] && originalNavTopHtml !== null) navs[0].innerHTML = originalNavTopHtml;
    if (navs[1] && originalNavBottomHtml !== null) navs[1].innerHTML = originalNavBottomHtml;
    if (countP && originalCountText !== null) countP.innerHTML = originalCountText;
    refreshPanelUi();
  }

  function formatCompactDate(num) {
    const s = String(num || '');
    if (s.length !== 8 || s === '00000000') return '';
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();
