(() => {
  'use strict';

  const PAGE_SIZE = 48;

  const LANG_NAMES = {
    en: 'English',
    ru: 'Russian',
    es: 'Spanish',
    'zh-Hans': 'Chinese (Simplified)',
    'zh-Hant': 'Chinese (Traditional)',
    ko: 'Korean',
    'pt-br': 'Portuguese (Brazil)',
    pt: 'Portuguese',
    fr: 'French',
    de: 'German',
    it: 'Italian',
    pl: 'Polish',
    vi: 'Vietnamese',
    id: 'Indonesian',
    tr: 'Turkish',
    th: 'Thai',
    uk: 'Ukrainian',
    ja: 'Japanese',
    ar: 'Arabic',
    cs: 'Czech',
    hu: 'Hungarian',
    ro: 'Romanian',
    nl: 'Dutch',
    'pt-pt': 'Portuguese (Portugal)',
    no: 'Norwegian',
    fi: 'Finnish',
    sv: 'Swedish',
    bg: 'Bulgarian',
    da: 'Danish',
    el: 'Greek',
    ms: 'Malay',
    ga: 'Irish',
    lv: 'Latvian',
    ca: 'Catalan',
    hi: 'Hindi',
    eu: 'Basque',
    gl: 'Galician',
    et: 'Estonian',
    gd: 'Scottish Gaelic',
    ta: 'Tamil',
    la: 'Latin',
    be: 'Belarusian',
    he: 'Hebrew',
    sk: 'Slovak',
    sl: 'Slovenian',
    eo: 'Esperanto',
    bs: 'Bosnian',
    fa: 'Persian',
    kk: 'Kazakh',
  };

  const LENGTH_LABELS = {
    1: 'Very short (<2h)',
    2: 'Short (2–10h)',
    3: 'Medium (10–30h)',
    4: 'Long (30–50h)',
    5: 'Very long (>50h)',
  };

  const PLAT_LABELS = {
    win: 'Windows',
    lin: 'Linux',
    mac: 'macOS',
    and: 'Android',
    ios: 'iOS',
    web: 'Browser',
    swi: 'Switch',
    psp: 'PSP',
    psv: 'PS Vita',
    ps4: 'PS4',
    ps3: 'PS3',
    ps2: 'PS2',
    nds: 'DS',
    n3d: '3DS',
    dos: 'DOS',
    oth: 'Other',
    dvd: 'DVD Player',
    bdp: 'Blu-ray Player',
    mob: 'Mobile (feature phone)',
    p98: 'PC-98',
    p88: 'PC-88',
    x68: 'X68000',
    vnd: 'VNDS',
    drc: 'Dreamcast',
    xb3: 'Xbox 360',
    xbo: 'Xbox One',
    ps1: 'PS1',
    ps5: 'PS5',
    gba: 'Game Boy Advance',
    gbc: 'Game Boy Color',
    xxs: 'Xbox Series X/S',
    fmt: 'FM Towns',
    sat: 'Saturn',
    msx: 'MSX',
    pce: 'PC Engine',
    sw2: 'Switch 2',
    wii: 'Wii',
    wiu: 'Wii U',
    pcf: 'PC-FX',
    scd: 'Sega CD',
    sfc: 'Super Famicom',
    nes: 'NES',
  };

  const ADMIN_DRAFT_KEY = 'vndb_mtl_admin_drafts_v1';
  const BLUR_PREF_KEY = 'vndb_mtl_blur_nsfw_v1';
  const RECENT_PREF_KEY = 'vndb_mtl_recent_closed_v1';
  const RECENT_SHOWN = 10; // rows before "Show more"; same number as RECENT_PREVIEW_SIZE in the build
  const THEME_PREF_KEY = 'vndb_mtl_theme_v1';
  const BLUR_PREF_TTL_MS = 24 * 60 * 60 * 1000;
  const RAW_OVERRIDES_URL =
    'https://raw.githubusercontent.com/desidia-cyber/vndb-mtl-directory/main/overrides/models.json';

  const CAT_LABELS = {
    cont: 'Content',
    ero: 'Sexual',
    tech: 'Technical',
  };

  const state = {
    catalog: null,
    preview: null, // { lang, total, pct } while only data/first.json is loaded
    recent: {}, // lang -> releases by the day they were added to VNDB, newest first
    recentOpen: false, // "Show more" pressed
    tagDescs: null, // id -> description, from data/tag-desc.json (loaded after the catalog)
    vns: [],
    tags: {},
    tagList: [],
    tagMeta: new Map(),
    tagChildren: new Map(),
    tagAncestors: new Map(),
    tagDescendants: new Map(),
    tagRootsByCat: { cont: [], ero: [], tech: [] },
    tagCountCacheKey: '',
    tagCounts: new Map(),
    filtered: [],
    page: 1,
    view: 'grid',
    blurNsfw: true,
    q: '',
    lang: 'en',
    model: 'any',
    minYear: 0,
    scope: 'all',
    reltype: 'any',
    releasedOnly: true,
    hasScript: false,
    length: 'any',
    platform: 'any',
    minRating: 0,
    minVotes: 0,
    sort: 'mtl_date',
    includeTags: [],
    excludeTags: [],
    tagMode: 'and',
    tagSpoil: 0,
    tagInherit: true,
    tbOpen: false,
    tbCat: 'popular',
    tbTrail: [],
    tbQuery: '',
    tbSort: 'count',
    tbHideEmpty: true,
    adminMode: false,
    adminDrafts: {},
    scriptsByVid: new Map(), // vid -> [script, ...]
    scriptsByRid: new Map(), // release id -> [script, ...] (the translation each script compares)
  };

  const el = {
    dbStatus: document.getElementById('db-status'),
    blurNsfw: document.getElementById('opt-blur-nsfw'),
    themeToggle: document.getElementById('btn-theme-toggle'),
    q: document.getElementById('f-query'),
    clearQ: document.getElementById('btn-clear-q'),
    lang: document.getElementById('f-lang'),
    model: document.getElementById('f-model'),
    minYear: document.getElementById('f-minyear'),
    sort: document.getElementById('f-sort'),
    scope: document.getElementById('f-scope'),
    reltype: document.getElementById('f-reltype'),
    released: document.getElementById('f-released'),
    hasScript: document.getElementById('f-script'),
    length: document.getElementById('f-length'),
    platform: document.getElementById('f-platform'),
    minRating: document.getElementById('f-minrating'),
    minVotes: document.getElementById('f-minvotes'),
    tagInput: document.getElementById('f-tag-input'),
    tagSuggestions: document.getElementById('tag-suggestions'),
    tagMode: document.getElementById('f-tag-mode'),
    tagSpoil: document.getElementById('f-tag-spoil'),
    tagInherit: document.getElementById('f-tag-inherit'),
    browseTagsBtn: document.getElementById('btn-browse-tags'),
    browseTagsCount: document.getElementById('browse-tags-count'),
    activeTags: document.getElementById('active-tags'),
    resetBtn: document.getElementById('btn-reset'),
    tbModal: document.getElementById('tag-browser-modal'),
    tbSubtitle: document.getElementById('tb-subtitle'),
    tbClose: document.getElementById('tb-close'),
    tbSearch: document.getElementById('tb-search'),
    tbSort: document.getElementById('tb-sort'),
    tbHideEmpty: document.getElementById('tb-hide-empty'),
    tbBreadcrumbs: document.getElementById('tb-breadcrumbs'),
    tbList: document.getElementById('tb-list'),
    tbSelected: document.getElementById('tb-selected'),
    tbClear: document.getElementById('tb-clear'),
    tbDone: document.getElementById('tb-done'),
    viewGrid: document.getElementById('btn-view-grid'),
    viewTable: document.getElementById('btn-view-table'),
    summaryTop: document.getElementById('results-summary'),
    summaryBottom: document.getElementById('results-summary-bottom'),
    pagTop: document.getElementById('pagination-top'),
    pagBottom: document.getElementById('pagination-bottom'),
    errorBanner: document.getElementById('error-banner'),
    container: document.getElementById('results-container'),
    adminBar: document.getElementById('admin-bar'),
    adminDraftCount: document.getElementById('admin-draft-count'),
    adminCopy: document.getElementById('btn-admin-copy'),
    adminClear: document.getElementById('btn-admin-clear'),
    adminExit: document.getElementById('btn-admin-exit'),
  };

  function modelFamily(modelName) {
    const m = String(modelName || '').toLowerCase();
    if (/claude|opus|sonnet|haiku|fable/.test(m)) return 'Claude';
    if (/\bgpt\b|chatgpt|\bsol\b|\bastra\b|\bluna\b|\bo[134](?:\b|-)/.test(m)) return 'GPT / OpenAI';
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
    if (/ollama|lm studio|koboldcpp|local llm/.test(m)) return 'Local LLM';
    if (/unnamed llm/.test(m)) return 'Unnamed LLM';
    if (/deepl/.test(m)) return 'DeepL';
    if (/sugoi/.test(m)) return 'Sugoi';
    if (/google translate|google mtl|\bgtl\b/.test(m)) return 'Google Translate';
    if (/papago|yandex|bing|baidu|systran|nllb|mtl engine|translation engine/.test(m)) return 'Other MT';
    return 'Other';
  }

  function loadAdminDrafts() {
    try {
      const raw = localStorage.getItem(ADMIN_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') state.adminDrafts = parsed;
      }
    } catch {
      state.adminDrafts = {};
    }
  }

  // Remember the blur-NSFW choice for 24 hours (per browser).
  function loadBlurPref() {
    try {
      const raw = localStorage.getItem(BLUR_PREF_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.value === 'boolean' &&
        typeof parsed.savedAt === 'number' &&
        Date.now() - parsed.savedAt < BLUR_PREF_TTL_MS
      ) {
        state.blurNsfw = parsed.value;
      } else {
        localStorage.removeItem(BLUR_PREF_KEY);
      }
    } catch {
      // storage unavailable: keep default
    }
    if (el.blurNsfw) el.blurNsfw.checked = state.blurNsfw;
  }

  function saveBlurPref() {
    try {
      localStorage.setItem(
        BLUR_PREF_KEY,
        JSON.stringify({ value: state.blurNsfw, savedAt: Date.now() })
      );
    } catch {
      // ignore storage errors
    }
  }

  function saveAdminDrafts() {
    try {
      localStorage.setItem(ADMIN_DRAFT_KEY, JSON.stringify(state.adminDrafts));
    } catch {
      // ignore storage quota errors
    }
    updateAdminBar();
  }

  function getReleaseModels(rel) {
    const rid = rel[0];
    if (state.adminDrafts && Array.isArray(state.adminDrafts[rid])) {
      return state.adminDrafts[rid];
    }
    return Array.isArray(rel[6]) ? rel[6] : [];
  }

  function releaseYear(rdate) {
    if (!rdate || rdate <= 0 || rdate >= 99990000) return 0;
    return Math.floor(rdate / 10000);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatIntDate(n) {
    if (!n || n <= 0 || n >= 99990000) return 'TBA';
    const s = String(n);
    if (s.length !== 8) return s;
    const y = s.slice(0, 4);
    const m = s.slice(4, 6);
    const d = s.slice(6, 8);
    if (m === '00' || m === '99') return y;
    if (d === '00' || d === '99') return `${y}-${m}`;
    return `${y}-${m}-${d}`;
  }

  // cv.t = VNDB's 256px thumbnail (~40 KB vs ~180 KB full size); covers are shown at most ~92px wide.
  // VNDB only makes a thumbnail for images larger than 256x400 (vn.nt marks the rest).
  function coverUrl(imgId, noThumb = false) {
    if (!imgId || !/^cv\d+$/.test(imgId)) return '';
    const num = Number(imgId.slice(2));
    const dir = String(num % 100).padStart(2, '0');
    return `https://t.vndb.org/${noThumb ? 'cv' : 'cv.t'}/${dir}/${num}.jpg`;
  }

  // Scripts hosted elsewhere (e.g. MAO Translations) link out instead of opening the built-in reader
  const EXT_ARROW = `<svg class="pill-ext" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"></path></svg>`;

  const SCRIPT_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7.5" height="16" rx="1.5"></rect><rect x="13.5" y="4" width="7.5" height="16" rx="1.5"></rect></svg>`;
  const COMPARE_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="5" height="16" rx="1.2"></rect><rect x="9.5" y="4" width="5" height="16" rx="1.2"></rect><rect x="16.5" y="4" width="5" height="16" rx="1.2"></rect></svg>`;

  function localScriptsForVid(vid) {
    return (state.scriptsByVid.get(vid) || []).filter((sc) => !sc.url);
  }

  function scriptModels(script, vn) {
    const models = new Set();
    if (!vn) return [];
    for (const lo of Object.values(vn.mtl || {})) {
      for (const rel of lo.r || []) {
        if (!script.releases || !script.releases.length || script.releases.includes(rel[0])) {
          getReleaseModels(rel).forEach((m) => models.add(m));
        }
      }
    }
    return [...models];
  }

  // Short distinguishing label when a VN has multiple scripts (e.g. "Patch v0.5.3", "Opus 5.5", "r168785")
  function scriptShortLabel(script, vn) {
    const m = (script.title || '').match(/\(([^()]{2,36})\)\s*$/);
    if (m && (!vn || !vn.t || !vn.t.includes(m[0]))) return m[1].trim();
    const mods = scriptModels(script, vn);
    if (mods.length) return mods.slice(0, 2).join(' / ');
    if (script.releases && script.releases.length) return script.releases[0];
    return script.id;
  }

  // Tooltip that says exactly which English translation a script compares and where it opens
  function scriptTitle(script) {
    const rels = (script.releases || []).join(', ');
    const which = rels ? ` from release ${rels}` : '';
    if (script.url) {
      return `Japanese and English${which} side by side, on ${script.source || 'the translators\u2019 site'}. Opens in a new tab.`;
    }
    const lines = script.lines ? ` (${script.lines.toLocaleString()} lines)` : '';
    return `Japanese and English${which} side by side${lines}. Opens the reader on this page.`;
  }

  // One pill per script. External ones name the site they open; in-site ones open the reader.
  function scriptPill(script, cls = '', shortTag = '') {
    const src = script.url ? script.source || 'external' : shortTag;
    const tagHtml = src ? `<span class="pill-src">${esc(src)}</span>` : '';
    const label = script.url
      ? `JP ⇄ EN script${tagHtml}${EXT_ARROW}`
      : `JP ⇄ EN script${tagHtml}`;
    const icon = cls ? '' : SCRIPT_ICON;
    return script.url
      ? `<a class="pill pill-script ${cls}" href="${esc(script.url)}" target="_blank" rel="noopener" title="${esc(scriptTitle(script))}">${icon}${label}</a>`
      : `<button type="button" class="pill pill-script ${cls}" data-script="${esc(script.id)}" title="${esc(scriptTitle(script))}">${icon}${label}</button>`;
  }

  function compareScriptsPill(localScripts, cls = '') {
    if (!localScripts || localScripts.length < 2) return '';
    const icon = cls ? '' : COMPARE_ICON;
    const text = cls ? 'Compare' : 'Compare scripts';
    const tip = `Compare ${localScripts.length} English translations of this VN side by side alongside the Japanese script.`;
    return `<button type="button" class="pill pill-compare ${cls}" data-compare="${esc(localScripts[0].id)},${esc(localScripts[1].id)}" title="${esc(tip)}">${icon}${text}</button>`;
  }

  function scriptPillsForVn(vn, cls = '') {
    const all = state.scriptsByVid.get(vn.id) || [];
    if (!all.length) return '';
    const multi = all.length > 1;
    const pills = all.map((sc) => scriptPill(sc, cls, multi && !sc.url ? scriptShortLabel(sc, vn) : '')).join('');
    const local = all.filter((sc) => !sc.url);
    return pills + compareScriptsPill(local, cls);
  }

  function scriptPillSm(vn) {
    return scriptPillsForVn(vn, 'pill-script-sm');
  }

  function scriptVids(script) {
    const set = new Set();
    if (script && script.vid) set.add(script.vid);
    for (const v of (script && script.vids) || []) if (v) set.add(v);
    return [...set];
  }

  // Small marker on the release row whose English a script compares
  // (one release can cover several VNs, e.g. Umineko's arcs or compilations, so match all listed vids)
  function releaseScriptChips(rid, vid) {
    return (state.scriptsByRid.get(rid) || [])
      .filter((sc) => scriptVids(sc).includes(vid))
      .map((sc) =>
        sc.url
          ? `<a class="rel-script" href="${esc(sc.url)}" target="_blank" rel="noopener" title="${esc(scriptTitle(sc))}">${SCRIPT_ICON}Script${EXT_ARROW}</a>`
          : `<button type="button" class="rel-script" data-script="${esc(sc.id)}" title="${esc(scriptTitle(sc))}">${SCRIPT_ICON}Script</button>`
      )
      .join('');
  }

  // Safety net: if a thumbnail is missing, fall back to the full-size cover once
  function coverFallback(event) {
    const img = event.target;
    if (img && img.tagName === 'IMG' && img.src.includes('t.vndb.org/cv.t/')) {
      img.src = img.src.replace('/cv.t/', '/cv/');
    }
  }

  function langName(code) {
    return LANG_NAMES[code] || code.toUpperCase();
  }

  // URL-driven view settings back to their defaults (admin mode is left alone)
  function resetViewState() {
    Object.assign(state, {
      q: '', lang: 'en', model: 'any', minYear: 0, scope: 'all', reltype: 'any',
      releasedOnly: true, hasScript: false,
      length: 'any', platform: 'any', minRating: 0, minVotes: 0, sort: 'mtl_date',
      view: 'grid', includeTags: [], excludeTags: [], tagMode: 'and', tagSpoil: 0,
      tagInherit: true, page: 1,
    });
  }

  function readUrlState() {
    const p = new URLSearchParams(location.search);
    if (p.has('q')) state.q = p.get('q') || '';
    if (p.has('lang')) state.lang = p.get('lang') || 'en';
    if (p.has('model')) state.model = p.get('model') || 'any';
    if (p.has('year')) state.minYear = Number(p.get('year')) || 0;
    if (p.has('scope')) state.scope = p.get('scope') || 'all';
    // Old links used scope=has-script before it became its own toggle
    if (state.scope === 'has-script') {
      state.scope = 'all';
      state.hasScript = true;
    }
    if (p.get('script') === '1') state.hasScript = true;
    if (p.get('upcoming') === '1') state.releasedOnly = false;
    if (p.has('rel')) state.reltype = p.get('rel') || 'any';
    if (p.has('len')) state.length = p.get('len') || 'any';
    if (p.has('plat')) state.platform = p.get('plat') || 'any';
    if (p.has('mr')) state.minRating = Number(p.get('mr')) || 0;
    if (p.has('mv')) state.minVotes = Number(p.get('mv')) || 0;
    if (p.has('sort')) state.sort = p.get('sort') || 'mtl_date';
    if (p.has('view')) state.view = p.get('view') === 'table' ? 'table' : 'grid';
    if (p.has('tags')) state.includeTags = p.get('tags').split(',').filter(Boolean);
    if (p.has('xtags')) state.excludeTags = p.get('xtags').split(',').filter(Boolean);
    if (p.get('tmode') === 'or') state.tagMode = 'or';
    if (p.has('tspoil')) state.tagSpoil = Math.min(2, Math.max(0, Number(p.get('tspoil')) || 0));
    if (p.get('tinh') === '0') state.tagInherit = false;
    if (p.has('p')) state.page = Math.max(1, Number(p.get('p')) || 1);
    if (p.get('admin') === '1') state.adminMode = true;
  }

  function writeUrlState() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.lang !== 'en') p.set('lang', state.lang);
    if (state.model !== 'any') p.set('model', state.model);
    if (state.minYear > 0) p.set('year', String(state.minYear));
    if (state.scope !== 'all') p.set('scope', state.scope);
    if (state.reltype !== 'any') p.set('rel', state.reltype);
    if (state.hasScript) p.set('script', '1');
    if (!state.releasedOnly) p.set('upcoming', '1');
    if (state.length !== 'any') p.set('len', state.length);
    if (state.platform !== 'any') p.set('plat', state.platform);
    if (state.minRating > 0) p.set('mr', String(state.minRating));
    if (state.minVotes > 0) p.set('mv', String(state.minVotes));
    if (state.sort !== 'mtl_date') p.set('sort', state.sort);
    if (state.view !== 'grid') p.set('view', state.view);
    if (state.includeTags.length) p.set('tags', state.includeTags.join(','));
    if (state.excludeTags.length) p.set('xtags', state.excludeTags.join(','));
    if (state.tagMode !== 'and') p.set('tmode', state.tagMode);
    if (state.tagSpoil > 0) p.set('tspoil', String(state.tagSpoil));
    if (!state.tagInherit) p.set('tinh', '0');
    if (state.page > 1) p.set('p', String(state.page));
    if (state.adminMode) p.set('admin', '1');

    const qs = p.toString();
    const nextUrl = (qs ? `${location.pathname}?${qs}` : location.pathname) + location.hash;
    history.replaceState(null, '', nextUrl);
  }

  function syncControlsFromState() {
    el.q.value = state.q;
    el.clearQ.classList.toggle('hidden', !state.q);
    el.lang.value = state.lang;
    msModel.sync();
    el.minYear.value = String(state.minYear);
    el.sort.value = state.sort;
    el.scope.value = state.scope;
    el.reltype.value = state.reltype;
    el.released.setAttribute('aria-pressed', String(state.releasedOnly));
    el.hasScript.setAttribute('aria-pressed', String(state.hasScript));
    el.length.value = state.length;
    el.platform.value = state.platform;
    el.minRating.value = String(state.minRating);
    el.minVotes.value = String(state.minVotes);
    el.tagMode.value = state.tagMode;
    el.tagSpoil.value = String(state.tagSpoil);
    el.tagInherit.checked = state.tagInherit;
    el.viewGrid.classList.toggle('active', state.view === 'grid');
    el.viewTable.classList.toggle('active', state.view === 'table');
    renderActiveTags();
    updateAdminBar();
  }

  function getMtlEntry(vn, lang) {
    const normalizeRel = (rel, rlang) => ({
      rid: rel[0],
      title: rel[1],
      patch: Boolean(rel[2]),
      official: Boolean(rel[3]),
      complete: Boolean(rel[4]),
      date: rel[5] || 0,
      models: getReleaseModels(rel),
      lang: rlang,
    });

    if (lang === 'all') {
      let merged = null;
      for (const [l, e] of Object.entries(vn.mtl || {})) {
        if (!merged) {
          merged = { p: e.p, f: e.f, o: e.o, u: e.u, c: e.c, d: e.d, r: [] };
        } else {
          merged.p |= e.p;
          merged.f |= e.f;
          merged.o |= e.o;
          merged.u |= e.u;
          merged.c |= e.c;
          if (e.d > merged.d) merged.d = e.d;
        }
        for (const rel of e.r || []) {
          merged.r.push(normalizeRel(rel, l));
        }
      }
      if (merged) merged.r.sort((a, b) => b.date - a.date);
      return merged;
    }
    const e = vn.mtl && vn.mtl[lang];
    if (!e) return null;
    return {
      ...e,
      r: (e.r || []).map((rel) => normalizeRel(rel, lang)),
    };
  }

  function releaseMatchesModel(rel, modelFilter) {
    if (modelFilter === 'any') return true;
    if (modelFilter.includes('|')) return modelFilter.split('|').some((f) => releaseMatchesModel(rel, f));
    const mods = rel.models || [];
    if (modelFilter === 'known') return mods.length > 0;
    if (modelFilter === 'unknown') return mods.length === 0;
    if (modelFilter.startsWith('fam:')) {
      const fam = modelFilter.slice(4);
      return mods.some((m) => modelFamily(m) === fam);
    }
    if (modelFilter.startsWith('mod:')) {
      const target = modelFilter.slice(4);
      return mods.includes(target);
    }
    return true;
  }

  function releaseMatchesType(rel, reltype) {
    if (reltype === 'any') return true;
    if (reltype === 'complete') return rel.complete;
    if (reltype === 'patch') return rel.patch;
    if (reltype === 'full') return !rel.patch;
    if (reltype === 'unofficial') return !rel.official;
    if (reltype === 'official') return rel.official;
    return true;
  }

  // Release dates are YYYYMMDD ints; unknown parts are 99 (20269999 = "sometime in 2026"),
  // so a plain comparison treats a partial date as released only once its whole period is over.
  // 0 = TBA. Recomputed per filter pass so a tab left open overnight stays correct.
  function todayInt() {
    const d = new Date();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }

  function tagTip(meta) {
    return meta.desc
      ? `${meta.name} (${CAT_LABELS[meta.cat] || meta.cat}) — ${meta.desc}\nClick to include · Shift+Click to exclude`
      : `${meta.name} (${CAT_LABELS[meta.cat] || meta.cat}) — Click to include · Shift+Click to exclude`;
  }

  function buildTagTaxonomy(rawTags) {
    state.tags = rawTags || {};
    state.tagMeta = new Map();
    state.tagChildren = new Map();
    state.tagAncestors = new Map();
    state.tagDescendants = new Map();
    state.tagRootsByCat = { cont: [], ero: [], tech: [] };

    for (const [id, tuple] of Object.entries(state.tags)) {
      const name = tuple[0] || id;
      const cat = tuple[1] || 'cont';
      const parents = Array.isArray(tuple[2]) ? tuple[2] : [];
      const aliases = typeof tuple[3] === 'string' ? tuple[3] : '';
      const desc = (typeof tuple[4] === 'string' && tuple[4]) || (state.tagDescs && state.tagDescs[id]) || '';
      const applicable = tuple[5] !== 0;

      state.tagMeta.set(id, {
        id,
        name,
        cat,
        parents,
        aliases,
        desc,
        applicable,
        nameLower: name.toLowerCase(),
        aliasLower: aliases.toLowerCase(),
        descLower: desc.toLowerCase(),
        path: '',
      });
    }

    // Build children adjacency & roots
    for (const t of state.tagMeta.values()) {
      const validParents = t.parents.filter((pid) => state.tagMeta.has(pid));
      t.parents = validParents;
      if (validParents.length === 0) {
        if (!state.tagRootsByCat[t.cat]) state.tagRootsByCat[t.cat] = [];
        state.tagRootsByCat[t.cat].push(t.id);
      } else {
        for (const pid of validParents) {
          let kids = state.tagChildren.get(pid);
          if (!kids) {
            kids = [];
            state.tagChildren.set(pid, kids);
          }
          kids.push(t.id);
        }
      }
    }

    // Precompute primary parent breadcrumb path, ancestors (including self), and descendants (including self)
    const getAncestors = (tid) => {
      if (state.tagAncestors.has(tid)) return state.tagAncestors.get(tid);
      const seen = new Set([tid]);
      const stack = [tid];
      while (stack.length) {
        const cur = stack.pop();
        const meta = state.tagMeta.get(cur);
        if (!meta) continue;
        for (const pid of meta.parents) {
          if (!seen.has(pid)) {
            seen.add(pid);
            stack.push(pid);
          }
        }
      }
      const arr = Array.from(seen);
      state.tagAncestors.set(tid, arr);
      return arr;
    };

    const getDescendants = (tid) => {
      if (state.tagDescendants.has(tid)) return state.tagDescendants.get(tid);
      const seen = new Set([tid]);
      const stack = [tid];
      while (stack.length) {
        const cur = stack.pop();
        const kids = state.tagChildren.get(cur);
        if (!kids) continue;
        for (const cid of kids) {
          if (!seen.has(cid)) {
            seen.add(cid);
            stack.push(cid);
          }
        }
      }
      state.tagDescendants.set(tid, seen);
      return seen;
    };

    for (const t of state.tagMeta.values()) {
      getAncestors(t.id);
      getDescendants(t.id);

      // Build primary path (walking parents[0])
      const chain = [];
      const seen = new Set([t.id]);
      let cur = t.parents[0];
      while (cur && !seen.has(cur) && chain.length < 6) {
        seen.add(cur);
        const pm = state.tagMeta.get(cur);
        if (!pm) break;
        chain.unshift(pm.name);
        cur = pm.parents[0];
      }
      t.path = chain.join(' › ');
    }

    state.tagList = Array.from(state.tagMeta.values()).sort((a, b) => a.name.localeCompare(b.name));
    state.tagCountCacheKey = '';
  }

  function ensureTagCounts() {
    const key = `${state.lang}|${state.tagSpoil}|${state.tagInherit ? 1 : 0}`;
    if (state.tagCountCacheKey === key) return state.tagCounts;

    const counts = new Map();
    const spoil = state.tagSpoil;
    const inherit = state.tagInherit;

    for (const vn of state.vns) {
      if (state.lang !== 'all' && (!vn.mtl || !vn.mtl[state.lang])) continue;

      const direct = [];
      if (vn.tg && vn.tg.length) direct.push(...vn.tg);
      if (spoil >= 1 && vn.tg1 && vn.tg1.length) direct.push(...vn.tg1);
      if (spoil >= 2 && vn.tg2 && vn.tg2.length) direct.push(...vn.tg2);
      if (direct.length === 0) continue;

      if (inherit) {
        const seen = new Set();
        for (const tid of direct) {
          const ancs = state.tagAncestors.get(tid);
          if (ancs) {
            for (const a of ancs) seen.add(a);
          } else {
            seen.add(tid);
          }
        }
        for (const tid of seen) {
          counts.set(tid, (counts.get(tid) || 0) + 1);
        }
      } else {
        for (const tid of direct) {
          counts.set(tid, (counts.get(tid) || 0) + 1);
        }
      }
    }

    state.tagCounts = counts;
    state.tagCountCacheKey = key;
    return counts;
  }

  function getTagMatchSet(tid) {
    if (state.tagInherit) {
      return state.tagDescendants.get(tid) || new Set([tid]);
    }
    return new Set([tid]);
  }

  function vnMatchesTagSet(vn, targetSet, maxSpoil) {
    if (vn.tg) {
      for (let i = 0; i < vn.tg.length; i++) {
        if (targetSet.has(vn.tg[i])) return true;
      }
    }
    if (maxSpoil >= 1 && vn.tg1) {
      for (let i = 0; i < vn.tg1.length; i++) {
        if (targetSet.has(vn.tg1[i])) return true;
      }
    }
    if (maxSpoil >= 2 && vn.tg2) {
      for (let i = 0; i < vn.tg2.length; i++) {
        if (targetSet.has(vn.tg2[i])) return true;
      }
    }
    return false;
  }

  function setTagFilter(tid, mode) {
    if (!tid) return;
    if (mode === 'include') {
      if (state.includeTags.includes(tid)) {
        state.includeTags = state.includeTags.filter((x) => x !== tid);
      } else {
        state.includeTags.push(tid);
        state.excludeTags = state.excludeTags.filter((x) => x !== tid);
      }
    } else if (mode === 'exclude') {
      if (state.excludeTags.includes(tid)) {
        state.excludeTags = state.excludeTags.filter((x) => x !== tid);
      } else {
        state.excludeTags.push(tid);
        state.includeTags = state.includeTags.filter((x) => x !== tid);
      }
    } else {
      state.includeTags = state.includeTags.filter((x) => x !== tid);
      state.excludeTags = state.excludeTags.filter((x) => x !== tid);
    }
    renderActiveTags();
    applyFilters(true);
    if (state.tbOpen) renderTagBrowser();
  }

  // While only the first-page snapshot is loaded, it can answer exactly one question:
  // page 1 of the default view. Anything else waits for the full catalog.
  function previewCovers() {
    const pv = state.preview;
    return Boolean(
      pv &&
        state.lang === pv.lang &&
        !state.q &&
        state.model === 'any' &&
        state.minYear === 0 &&
        state.scope === 'all' &&
        state.reltype === 'any' &&
        state.releasedOnly &&
        !state.hasScript &&
        state.length === 'any' &&
        state.platform === 'any' &&
        state.minRating === 0 &&
        state.minVotes === 0 &&
        state.sort === 'mtl_date' &&
        state.includeTags.length === 0 &&
        state.excludeTags.length === 0
    );
  }

  function previewWaitText() {
    const pct = state.preview ? state.preview.pct : 0;
    return pct > 0
      ? `${pct}% downloaded — your results appear as soon as it finishes.`
      : 'Your results appear as soon as it finishes.';
  }

  function renderPreviewWait() {
    const langLabel = state.lang === 'all' ? 'all languages' : langName(state.lang);
    el.summaryTop.textContent = `Loading the full catalog (${langLabel})…`;
    el.summaryBottom.textContent = '';
    el.pagTop.innerHTML = '';
    el.pagBottom.innerHTML = '';
    el.container.className = 'results-grid';
    el.container.innerHTML = `<div class="empty-state"><h3>Loading the full catalog…</h3><p id="preview-wait">${esc(previewWaitText())}</p></div>`;
  }

  function updateResetBtn() {
    const hasActiveFilter =
      Boolean(state.q) ||
      state.model !== 'any' ||
      state.minYear > 0 ||
      state.scope !== 'all' ||
      state.reltype !== 'any' ||
      !state.releasedOnly ||
      state.hasScript ||
      state.length !== 'any' ||
      state.platform !== 'any' ||
      state.minRating > 0 ||
      state.minVotes > 0 ||
      state.includeTags.length > 0 ||
      state.excludeTags.length > 0 ||
      state.tagMode !== 'and' ||
      state.tagSpoil > 0 ||
      !state.tagInherit;
    el.resetBtn.classList.toggle('hidden', !hasActiveFilter);
  }

  function applyFilters(resetPage = true) {
    if (resetPage) state.page = 1;
    renderRecent();
    if (state.preview && !previewCovers()) {
      state.filtered = [];
      updateResetBtn();
      if (el.tbDone) el.tbDone.textContent = 'Show matching VNs';
      writeUrlState();
      renderPreviewWait();
      return;
    }
    const tokens = state.q
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const includeSets = state.includeTags.map((tid) => getTagMatchSet(tid));
    const excludeSets = state.excludeTags.map((tid) => getTagMatchSet(tid));
    const maxSpoil = state.tagSpoil;
    const matchAny = state.tagMode === 'or';

    const today = todayInt();
    const out = [];
    for (const vn of state.vns) {
      const mtl = getMtlEntry(vn, state.lang);
      if (!mtl) continue;

      // Filter releases by reltype, year cutoff, and model filter together
      const matchingRels = mtl.r.filter((rel) => {
        if (!releaseMatchesType(rel, state.reltype)) return false;
        if (state.releasedOnly && (!rel.date || rel.date > today)) return false;
        if (state.minYear > 0 && releaseYear(rel.date) < state.minYear) return false;
        if (!releaseMatchesModel(rel, state.model)) return false;
        return true;
      });
      if (matchingRels.length === 0) continue;

      if (state.scope === 'mtl-only' && state.lang !== 'all') {
        if (vn.hl && vn.hl.includes(state.lang)) continue;
      } else if (state.scope === 'has-human' && state.lang !== 'all') {
        if (!vn.hl || !vn.hl.includes(state.lang)) continue;
      }
      if (state.hasScript && !state.scriptsByVid.has(vn.id)) continue;

      if (state.length !== 'any' && String(vn.len) !== state.length) continue;
      if (state.platform !== 'any' && (!vn.pl || !vn.pl.includes(state.platform))) continue;
      if (state.minRating > 0 && (vn.r || 0) < state.minRating) continue;
      if (state.minVotes > 0 && (vn.vc || 0) < state.minVotes) continue;

      if (includeSets.length) {
        if (matchAny) {
          let anyOk = false;
          for (let i = 0; i < includeSets.length; i++) {
            if (vnMatchesTagSet(vn, includeSets[i], maxSpoil)) {
              anyOk = true;
              break;
            }
          }
          if (!anyOk) continue;
        } else {
          let allOk = true;
          for (let i = 0; i < includeSets.length; i++) {
            if (!vnMatchesTagSet(vn, includeSets[i], maxSpoil)) {
              allOk = false;
              break;
            }
          }
          if (!allOk) continue;
        }
      }
      if (excludeSets.length) {
        let bad = false;
        for (let i = 0; i < excludeSets.length; i++) {
          if (vnMatchesTagSet(vn, excludeSets[i], maxSpoil)) {
            bad = true;
            break;
          }
        }
        if (bad) continue;
      }

      if (tokens.length) {
        let ok = true;
        for (const tok of tokens) {
          if (!vn._search.includes(tok)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }

      const maxRelDate = matchingRels.reduce((mx, r) => (r.date > mx ? r.date : mx), 0);
      out.push({ vn, mtl: { ...mtl, d: maxRelDate, r: matchingRels } });
    }

    // Sort
    out.sort((a, b) => {
      if (state.sort === 'mtl_date') {
        return (b.mtl.d - a.mtl.d) || (b.vn.r - a.vn.r) || (b.vn.vc - a.vn.vc);
      }
      if (state.sort === 'rating') {
        return (b.vn.r - a.vn.r) || (b.vn.vc - a.vn.vc);
      }
      if (state.sort === 'votes') {
        return (b.vn.vc - a.vn.vc) || (b.vn.r - a.vn.r);
      }
      if (state.sort === 'vn_date') {
        return (b.vn.rel - a.vn.rel) || (b.vn.r - a.vn.r);
      }
      if (state.sort === 'title') {
        return a.vn.t.localeCompare(b.vn.t);
      }
      return 0;
    });

    state.filtered = out;
    updateResetBtn();

    if (el.tbDone) {
      el.tbDone.textContent = `Show ${out.length.toLocaleString()} matching VN${out.length === 1 ? '' : 's'}`;
    }

    writeUrlState();
    renderResults();
  }

  function renderPagination(target, totalPages) {
    if (totalPages <= 1) {
      target.innerHTML = '';
      return;
    }
    const p = state.page;
    const btns = [];
    const addBtn = (label, page, disabled, active) => {
      btns.push(
        `<button type="button" data-page="${page}" ${disabled ? 'disabled' : ''} class="${active ? 'active' : ''}">${label}</button>`
      );
    };

    addBtn('&laquo; Prev', p - 1, p <= 1, false);
    const start = Math.max(1, p - 2);
    const end = Math.min(totalPages, p + 2);
    if (start > 1) {
      addBtn('1', 1, false, p === 1);
      if (start > 2) btns.push('<span style="color:var(--muted);padding:0 4px">…</span>');
    }
    for (let i = start; i <= end; i++) {
      addBtn(String(i), i, false, i === p);
    }
    if (end < totalPages) {
      if (end < totalPages - 1) btns.push('<span style="color:var(--muted);padding:0 4px">…</span>');
      addBtn(String(totalPages), totalPages, false, p === totalPages);
    }
    addBtn('Next &raquo;', p + 1, p >= totalPages, false);

    target.innerHTML = btns.join('');
    target.querySelectorAll('button[data-page]').forEach((b) => {
      b.addEventListener('click', () => {
        state.page = Number(b.dataset.page);
        writeUrlState();
        renderResults();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  // "Recently added to VNDB" panel. Follows the language selector only, not the other filters.
  let recentHtml = '';
  function renderRecent() {
    const card = document.getElementById('recent-card');
    const rows = state.recent[state.lang] || [];
    card.classList.toggle('hidden', !rows.length);
    if (!rows.length) return;

    const dayMs = (n) => Date.UTC(Math.floor(n / 10000), (Math.floor(n / 100) % 100) - 1, n % 100);
    const html = rows
      .slice(0, state.recentOpen ? rows.length : RECENT_SHOWN)
      .map((row) => {
        const added = new Date(dayMs(row.a)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        // Out for over a week before it was added: easy to miss in the date-sorted results.
        // Unknown parts of a date are 99 (or 00): count from the end of that month or year.
        const y = Math.floor(row.d / 10000);
        const m = Math.floor(row.d / 100) % 100;
        const day = row.d % 100;
        const out = m < 1 || m > 12 ? Date.UTC(y, 11, 31) : day < 1 || day > 31 ? Date.UTC(y, m, 0) : dayMs(row.d);
        const late = row.d > 0 && dayMs(row.a) - out > 7 * 864e5;
        const models = getReleaseModels([row.r, '', 0, 0, 0, 0, row.m])
          .map((m) => `<button type="button" class="model-badge" data-model="${esc(m)}" title="Filter by model: ${esc(m)}">${esc(m)}</button>`)
          .join('');
        const others = row.x && row.x.length
          ? `<span class="recent-extra" title="Also added: ${esc(row.x.join(', '))}">+${row.x.length}</span>`
          : '';
        const langs = state.lang === 'all' ? `<span class="recent-extra" title="${esc(row.l.map(langName).join(', '))}">${esc(row.l.slice(0, 4).join(', ').toUpperCase())}${row.l.length > 4 ? '…' : ''}</span>` : '';
        return `<li class="recent-row">
          <time class="recent-added" title="Added to VNDB on ${formatIntDate(row.a)}">${added}</time>
          <a class="recent-title" href="https://vndb.org/${esc(row.r)}" target="_blank" rel="noopener" title="${esc(`${row.t}\n${row.r}: ${row.rt}`)}">${esc(row.t)}</a>
          ${others}${langs}
          <span class="recent-models">${models}</span>
          <span class="recent-date${late ? ' late' : ''}" title="${late ? 'Release date, well before it was added to VNDB' : 'Release date'}">${formatIntDate(row.d)}</span>
        </li>`;
      })
      .join('');
    // Runs on every filter change: leave the DOM (and keyboard focus) alone when nothing changed
    if (html !== recentHtml) {
      recentHtml = html;
      document.getElementById('recent-list').innerHTML = html;
    }
    const more = document.getElementById('recent-more');
    more.classList.toggle('hidden', rows.length <= RECENT_SHOWN);
    more.setAttribute('aria-expanded', String(state.recentOpen));
    more.textContent = state.recentOpen ? 'Show fewer' : `Show ${rows.length - RECENT_SHOWN} more`;
  }

  function setupRecent() {
    const card = document.getElementById('recent-card');
    try {
      if (localStorage.getItem(RECENT_PREF_KEY) === '1') card.open = false;
    } catch {
      // storage unavailable: keep it open
    }
    card.addEventListener('toggle', () => {
      try {
        if (card.open) localStorage.removeItem(RECENT_PREF_KEY);
        else localStorage.setItem(RECENT_PREF_KEY, '1');
      } catch {
        // ignore storage errors
      }
    });
    document.getElementById('recent-more').addEventListener('click', () => {
      state.recentOpen = !state.recentOpen;
      renderRecent();
    });
    document.getElementById('recent-list').addEventListener('click', (event) => {
      const badge = event.target.closest('.model-badge');
      if (badge) filterByModel(badge.dataset.model);
    });
  }

  function filterByModel(m) {
    if (!m) return;
    const val = `mod:${m}`;
    msModel.ensure(val, m);
    state.model = val;
    msModel.sync();
    applyFilters(true);
  }

  function renderResults() {
    if (state.preview && (state.page > 1 || !previewCovers())) {
      renderPreviewWait();
      return;
    }
    // Preview: the snapshot holds page 1, but the summary and pager show the real total
    const total = state.preview ? state.preview.total : state.filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * PAGE_SIZE;
    const slice = state.filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const langLabel = state.lang === 'all' ? 'all languages' : langName(state.lang);
    const summaryText =
      total === 0
        ? `No matching MTL visual novels found for ${langLabel}.`
        : `Showing ${(startIdx + 1).toLocaleString()}–${(startIdx + slice.length).toLocaleString()} of ${total.toLocaleString()} MTL visual novels (${langLabel})`;
    el.summaryTop.textContent = summaryText;
    el.summaryBottom.textContent = summaryText;

    renderPagination(el.pagTop, totalPages);
    renderPagination(el.pagBottom, totalPages);

    if (slice.length === 0) {
      el.container.className = 'results-grid';
      el.container.innerHTML = `<div class="empty-state"><h3>No visual novels match your filters</h3><p>Try clearing some filters or switching the MTL language.</p></div>`;
      return;
    }

    if (state.view === 'table') {
      renderTableView(slice);
    } else {
      renderGridView(slice);
    }
  }

  function renderGridView(slice) {
    el.container.className = 'results-grid';
    el.container.innerHTML = slice
      .map(({ vn, mtl }) => {
        const imgSrc = coverUrl(vn.img, vn.nt);
        const isNsfw = (vn.sx || 0) >= 1.0 || (vn.vl || 0) >= 1.0;
        const shouldBlur = state.blurNsfw && isNsfw;
        const hasHumanInLang = state.lang !== 'all' && vn.hl && vn.hl.includes(state.lang);

        const ratingHtml =
          vn.r > 0
            ? `<span class="pill pill-rating" title="Bayesian rating (${vn.vc} votes)">★ ${(vn.r / 100).toFixed(2)} (${vn.vc})</span>`
            : `<span class="pill">No rating</span>`;

        const statusPill =
          state.lang === 'all'
            ? `<span class="pill pill-mtl">${Object.keys(vn.mtl).map((l) => l.toUpperCase()).join(', ')} MTL</span>`
            : hasHumanInLang
            ? `<span class="pill pill-human">Also has Human ${state.lang.toUpperCase()}</span>`
            : `<span class="pill pill-mtl-only">${state.lang.toUpperCase()} MTL-Only</span>`;

        const lenHtml = vn.len && LENGTH_LABELS[vn.len] ? `<span class="pill">${LENGTH_LABELS[vn.len]}</span>` : '';
        const dateHtml = vn.rel ? `<span class="pill">${formatIntDate(vn.rel)}</span>` : '';
        const scriptHtml = scriptPillsForVn(vn);

        const tagsHtml = (vn.tg || [])
          .slice(0, 7)
          .map((tid) => {
            const meta = state.tagMeta.get(tid);
            if (!meta) return '';
            return `<button type="button" class="vn-tag-btn" data-tag="${esc(tid)}" title="${esc(tagTip(meta))}">${esc(meta.name)}</button>`;
          })
          .join('');

        const relHtml = (mtl.r || [])
          .map((rel) => {
            const flags = [
              state.lang === 'all' ? rel.lang.toUpperCase() : '',
              rel.patch ? 'Patch' : 'Full',
              rel.official ? 'Official' : '',
              rel.complete ? '' : 'Partial',
            ]
              .filter(Boolean)
              .join(' · ');

            const modelBadges = (rel.models || [])
              .map(
                (m) =>
                  `<button type="button" class="model-badge" data-model="${esc(m)}" title="Filter by model: ${esc(m)}">${esc(m)}</button>`
              )
              .join('');

            const relScript = releaseScriptChips(rel.rid, vn.id);
            const adminBtn = state.adminMode
              ? `<button type="button" class="admin-tag-btn" data-rid="${esc(rel.rid)}" data-cur="${esc((rel.models || []).join(', '))}">${rel.models.length ? '✎ Edit' : '+ Model'}</button>`
              : '';

            return `
              <div class="rel-item">
                <div class="rel-top">
                  <a class="rel-link" href="https://vndb.org/${esc(rel.rid)}" target="_blank" rel="noopener" title="${esc(rel.title)}">
                    ${esc(rel.rid)}: ${esc(rel.title)}
                  </a>
                  <span class="rel-meta">
                    <span>${esc(flags)}</span>
                    <span>${formatIntDate(rel.date)}</span>
                  </span>
                </div>
                ${modelBadges || adminBtn || relScript ? `<div class="rel-models">${relScript}${modelBadges}${adminBtn}</div>` : ''}
              </div>
            `;
          });

        // First 3 releases are shown; the rest expand in place
        const SHOWN_RELS = 3;
        const moreCount = Math.max(0, relHtml.length - SHOWN_RELS);
        const releasesHtml = relHtml.slice(0, SHOWN_RELS).join('');
        const moreHtml = moreCount
          ? `<div class="rel-extra" hidden>${relHtml.slice(SHOWN_RELS).join('')}</div>
             <button type="button" class="rel-more-btn" aria-expanded="false" data-more="${moreCount}">${moreLabel(moreCount, false)}</button>`
          : '';

        return `
          <article class="vn-card">
            <div class="vn-card-top">
              <div class="vn-cover-wrap ${shouldBlur ? 'blurred' : ''}" data-blur="${shouldBlur ? '1' : '0'}">
                ${
                  imgSrc
                    ? `<img class="vn-cover" src="${esc(imgSrc)}" alt="" loading="lazy" decoding="async" width="92" height="128" referrerpolicy="no-referrer" />`
                    : `<div class="vn-cover-placeholder">No Cover</div>`
                }
                ${shouldBlur ? `<div class="nsfw-badge">NSFW<br/>Click</div>` : ''}
              </div>
              <div class="vn-info">
                <a class="vn-title" href="https://vndb.org/${esc(vn.id)}" target="_blank" rel="noopener">${esc(vn.t)}</a>
                ${vn.ot ? `<div class="vn-orig-title" title="${esc(vn.ot)}">${esc(vn.ot)}</div>` : ''}
                <div class="vn-metrics">
                  ${ratingHtml}
                  ${statusPill}
                  ${lenHtml}
                  ${dateHtml}
                  ${scriptHtml}
                </div>
                ${tagsHtml ? `<div class="vn-tags">${tagsHtml}</div>` : ''}
              </div>
            </div>
            <div class="vn-releases">
              ${releasesHtml}
              ${moreHtml}
            </div>
          </article>
        `;
      })
      .join('');

    // Wire click-to-reveal on blurred covers & tag filter buttons
    el.container.querySelectorAll('.vn-cover-wrap.blurred').forEach((wrap) => {
      wrap.addEventListener('click', () => {
        wrap.classList.remove('blurred');
        const badge = wrap.querySelector('.nsfw-badge');
        if (badge) badge.remove();
      });
    });

    el.container.querySelectorAll('.vn-tag-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const tid = btn.dataset.tag;
        if (!tid) return;
        setTagFilter(tid, e.shiftKey ? 'exclude' : 'include');
      });
    });

    el.container.querySelectorAll('.rel-more-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const extra = btn.previousElementSibling;
        const open = btn.getAttribute('aria-expanded') !== 'true';
        extra.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        btn.innerHTML = moreLabel(Number(btn.dataset.more), open);
      });
    });

    wireModelAndAdminButtons();
  }

  function moreLabel(n, open) {
    const chev = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'}"></path></svg>`;
    return open ? `${chev}Show fewer releases` : `${chev}Show ${n} more MTL release${n > 1 ? 's' : ''}`;
  }

  function wireModelAndAdminButtons() {
    el.container.querySelectorAll('[data-script]').forEach((btn) => {
      btn.addEventListener('click', () => ScriptReader.open(btn.dataset.script));
    });
    el.container.querySelectorAll('[data-compare]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [idA, idB] = (btn.dataset.compare || '').split(',');
        if (idA && idB) ScriptReader.openCompare(idA, idB);
      });
    });
    el.container.querySelectorAll('.model-badge').forEach((btn) => {
      btn.addEventListener('click', () => filterByModel(btn.dataset.model));
    });

    el.container.querySelectorAll('.admin-tag-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.rid;
        const cur = btn.dataset.cur || '';
        const input = window.prompt(
          `Enter AI/MT model(s) for ${rid} (comma-separated, e.g. "Claude Opus 5.5, Grok 4.7"). Leave empty to remove override:`,
          cur
        );
        if (input === null) return;
        const list = input
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (list.length === 0) {
          delete state.adminDrafts[rid];
        } else {
          state.adminDrafts[rid] = list;
        }
        saveAdminDrafts();
        applyFilters(false);
      });
    });
  }

  function renderTableView(slice) {
    el.container.className = 'results-table-wrap';
    const rows = slice
      .map(({ vn, mtl }) => {
        const hasHumanInLang = state.lang !== 'all' && vn.hl && vn.hl.includes(state.lang);
        const relLinks = (mtl.r || [])
          .slice(0, 3)
          .map(
            (rel) =>
              `<a href="https://vndb.org/${esc(rel.rid)}" target="_blank" rel="noopener" title="${esc(rel.title)}">${esc(rel.rid)}${rel.patch ? ' (P)' : ''}${rel.official ? ' (Off)' : ''}</a>`
          )
          .join(', ');

        const uniqueModels = Array.from(
          new Set((mtl.r || []).flatMap((rel) => rel.models || []))
        );
        const modelsHtml = uniqueModels
          .slice(0, 4)
          .map((m) => `<button type="button" class="model-badge" data-model="${esc(m)}">${esc(m)}</button>`)
          .join(' ');
        const firstRid = mtl.r && mtl.r[0] ? mtl.r[0].rid : '';
        const adminBtn =
          state.adminMode && firstRid
            ? ` <button type="button" class="admin-tag-btn" data-rid="${esc(firstRid)}" data-cur="${esc(uniqueModels.join(', '))}">+</button>`
            : '';

        return `
          <tr>
            <td>
              <a href="https://vndb.org/${esc(vn.id)}" target="_blank" rel="noopener" style="font-weight:600">${esc(vn.t)}</a>
              ${vn.ot ? `<div style="font-size:11px;color:var(--muted)">${esc(vn.ot)}</div>` : ''}
              ${scriptPillSm(vn)}
            </td>
            <td>${vn.r > 0 ? `<strong>${(vn.r / 100).toFixed(2)}</strong> <span style="color:var(--muted)">(${vn.vc})</span>` : '—'}</td>
            <td>${vn.len && LENGTH_LABELS[vn.len] ? LENGTH_LABELS[vn.len].split(' ')[0] : '—'}</td>
            <td>${formatIntDate(vn.rel)}</td>
            <td>${formatIntDate(mtl.d)}</td>
            <td>${modelsHtml || '<span style="color:var(--muted)">—</span>'}${adminBtn}</td>
            <td>
              ${
                state.lang === 'all'
                  ? Object.keys(vn.mtl).map((l) => l.toUpperCase()).join(', ')
                  : hasHumanInLang
                  ? `<span class="pill pill-human">Human + MTL</span>`
                  : `<span class="pill pill-mtl-only">MTL-Only</span>`
              }
            </td>
            <td style="white-space:nowrap">${relLinks}</td>
          </tr>
        `;
      })
      .join('');

    el.container.innerHTML = `
      <table class="results-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Rating</th>
            <th>Length</th>
            <th>VN Released</th>
            <th>Latest MTL</th>
            <th>AI / MT Model</th>
            <th>Status</th>
            <th>MTL Releases</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    wireModelAndAdminButtons();
  }

  function renderTagChipsInto(targetEl) {
    const chips = [
      ...state.includeTags.map((tid) => ({ tid, type: 'include' })),
      ...state.excludeTags.map((tid) => ({ tid, type: 'exclude' })),
    ];
    targetEl.innerHTML = chips
      .map(({ tid, type }) => {
        const meta = state.tagMeta.get(tid);
        const name = meta ? meta.name : tid;
        const prefix = type === 'include' ? '+' : '−';
        const flipTitle = type === 'include' ? 'Switch to Exclude (−)' : 'Switch to Include (+)';
        return `
          <span class="tag-chip ${type}" data-tid="${esc(tid)}" data-type="${type}">
            <button type="button" class="tag-chip-flip" data-tid="${esc(tid)}" data-next="${type === 'include' ? 'exclude' : 'include'}" title="${flipTitle}">${prefix}</button>
            <span>${esc(name)}</span>
            <button type="button" class="tag-chip-remove" data-tid="${esc(tid)}" title="Remove tag">&times;</button>
          </span>
        `;
      })
      .join('');

    targetEl.querySelectorAll('.tag-chip-flip').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTagFilter(btn.dataset.tid, btn.dataset.next);
      });
    });
    targetEl.querySelectorAll('.tag-chip-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTagFilter(btn.dataset.tid, 'remove');
      });
    });
  }

  function renderActiveTags() {
    renderTagChipsInto(el.activeTags);
    const totalActive = state.includeTags.length + state.excludeTags.length;
    if (el.browseTagsCount) {
      el.browseTagsCount.textContent = String(totalActive);
      el.browseTagsCount.classList.toggle('hidden', totalActive === 0);
    }
    if (state.tbOpen && el.tbSelected) {
      renderTagChipsInto(el.tbSelected);
    }
  }

  function searchTagsRanked(rawQuery, catFilter = 'all') {
    const q = rawQuery.trim().toLowerCase();
    const counts = ensureTagCounts();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const scored = [];

    for (const t of state.tagList) {
      if (catFilter !== 'all' && catFilter !== 'popular' && t.cat !== catFilter) continue;

      const cnt = counts.get(t.id) || 0;
      if (!tokens.length) {
        scored.push({ t, cnt, score: cnt });
        continue;
      }

      let nameExact = t.nameLower === q;
      let namePrefix = t.nameLower.startsWith(q);
      let matched = true;
      let matchQuality = 0;

      for (const tok of tokens) {
        if (t.nameLower.includes(tok)) {
          matchQuality += 10;
        } else if (t.aliasLower && t.aliasLower.includes(tok)) {
          matchQuality += 7;
        } else if (t.descLower && t.descLower.includes(tok)) {
          matchQuality += 3;
        } else {
          matched = false;
          break;
        }
      }
      if (!matched) continue;

      let rank = matchQuality * 10000 + Math.min(cnt, 9999);
      if (nameExact) rank += 1000000;
      else if (namePrefix) rank += 200000;
      scored.push({ t, cnt, score: rank });
    }

    scored.sort((a, b) => (b.score - a.score) || a.t.name.localeCompare(b.t.name));
    return scored;
  }

  function setupTagAutocomplete() {
    let activeIdx = -1;
    let currentMatches = [];

    const closeSuggestions = () => {
      el.tagSuggestions.classList.add('hidden');
      activeIdx = -1;
      currentMatches = [];
    };

    const renderSuggestions = () => {
      const raw = el.tagInput.value.trim();
      if (!raw) {
        closeSuggestions();
        return;
      }
      const isExclude = raw.startsWith('-');
      const query = (isExclude ? raw.slice(1) : raw).trim();
      if (!query) {
        closeSuggestions();
        return;
      }

      if (state.preview) {
        el.tagSuggestions.innerHTML = `<div class="tb-empty" style="padding:12px">Loading tags… ${esc(previewWaitText())}</div>`;
        el.tagSuggestions.classList.remove('hidden');
        activeIdx = -1;
        currentMatches = [];
        return;
      }
      currentMatches = searchTagsRanked(query, 'all').slice(0, 18);
      if (!currentMatches.length) {
        el.tagSuggestions.innerHTML = `<div class="tb-empty" style="padding:12px">No tags match "${esc(query)}". Try Browse Tags to explore the full tree.</div>`;
        el.tagSuggestions.classList.remove('hidden');
        activeIdx = -1;
        return;
      }

      activeIdx = 0;
      el.tagSuggestions.innerHTML = currentMatches
        .map(({ t, cnt }, idx) => {
          const isInc = state.includeTags.includes(t.id);
          const isExc = state.excludeTags.includes(t.id);
          const catLabel = CAT_LABELS[t.cat] || t.cat;
          return `
            <div class="tag-suggestion-item ${idx === activeIdx ? 'kb-active' : ''}" data-idx="${idx}" data-tid="${esc(t.id)}" data-exclude="${isExclude ? '1' : '0'}">
              <div class="tag-sug-main">
                <div class="tag-sug-title">
                  <span>${esc(t.name)}</span>
                  <span class="cat-badge cat-${esc(t.cat)}">${esc(catLabel)}</span>
                  ${t.aliases ? `<span class="tb-aliases">aka ${esc(t.aliases.slice(0, 48))}</span>` : ''}
                </div>
                ${t.path ? `<div class="tag-sug-path">${esc(t.path)}</div>` : ''}
              </div>
              <div class="tag-sug-actions">
                <span class="tag-sug-count">${cnt.toLocaleString()}</span>
                <button type="button" class="tag-act-btn inc ${isInc ? 'active' : ''}" data-tid="${esc(t.id)}" data-act="include" title="Include tag">+</button>
                <button type="button" class="tag-act-btn exc ${isExc ? 'active' : ''}" data-tid="${esc(t.id)}" data-act="exclude" title="Exclude tag">&minus;</button>
              </div>
            </div>
          `;
        })
        .join('');
      el.tagSuggestions.classList.remove('hidden');

      el.tagSuggestions.querySelectorAll('.tag-act-btn').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          setTagFilter(btn.dataset.tid, btn.dataset.act);
          el.tagInput.value = '';
          closeSuggestions();
        });
      });

      el.tagSuggestions.querySelectorAll('.tag-suggestion-item').forEach((item) => {
        item.addEventListener('mousedown', (e) => {
          if (e.target.closest('.tag-act-btn')) return;
          e.preventDefault();
          const tid = item.dataset.tid;
          const exc = item.dataset.exclude === '1';
          setTagFilter(tid, exc ? 'exclude' : 'include');
          el.tagInput.value = '';
          closeSuggestions();
        });
      });
    };

    const highlightActive = () => {
      el.tagSuggestions.querySelectorAll('.tag-suggestion-item').forEach((node, i) => {
        node.classList.toggle('kb-active', i === activeIdx);
        if (i === activeIdx) node.scrollIntoView({ block: 'nearest' });
      });
    };

    el.tagInput.addEventListener('input', renderSuggestions);

    el.tagInput.addEventListener('keydown', (e) => {
      if (el.tagSuggestions.classList.contains('hidden') || !currentMatches.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % currentMatches.length;
        highlightActive();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + currentMatches.length) % currentMatches.length;
        highlightActive();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = currentMatches[Math.max(0, activeIdx)];
        if (picked) {
          const isExclude = el.tagInput.value.trim().startsWith('-');
          setTagFilter(picked.t.id, isExclude ? 'exclude' : 'include');
          el.tagInput.value = '';
          closeSuggestions();
        }
      } else if (e.key === 'Escape') {
        closeSuggestions();
      }
    });

    el.tagInput.addEventListener('blur', () => {
      setTimeout(closeSuggestions, 160);
    });
  }

  function openTagBrowser(cat = null) {
    if (cat) {
      state.tbCat = cat;
      state.tbTrail = [];
    }
    state.tbOpen = true;
    el.tbModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    syncTagBrowserTabs();
    renderTagBrowser();
    el.tbSearch.focus();
  }

  function closeTagBrowser() {
    state.tbOpen = false;
    el.tbModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function syncTagBrowserTabs() {
    el.tbModal.querySelectorAll('.tb-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.cat === state.tbCat);
    });
  }

  function renderTagBrowser() {
    if (state.preview) {
      el.tbSubtitle.textContent = 'Loading tags…';
      renderTagChipsInto(el.tbSelected);
      el.tbList.innerHTML = `<div class="tb-empty">Loading the full catalog… ${esc(previewWaitText())}</div>`;
      return;
    }
    const counts = ensureTagCounts();
    const langLabel = state.lang === 'all' ? 'all languages' : langName(state.lang);
    el.tbSubtitle.textContent =
      `${state.tagList.length.toLocaleString()} searchable VNDB tags · counts for ${langLabel}` +
      (state.tagInherit ? ' (including child tags)' : ' (direct tags only)');

    renderTagChipsInto(el.tbSelected);
    el.tbDone.textContent = `Show ${state.filtered.length.toLocaleString()} matching VN${state.filtered.length === 1 ? '' : 's'}`;

    const q = state.tbQuery.trim();
    const isTreeCat = state.tbCat === 'cont' || state.tbCat === 'ero' || state.tbCat === 'tech';

    // Breadcrumbs only when in a tree category and not searching
    if (isTreeCat && !q && state.tbTrail.length > 0) {
      const crumbs = [
        `<button type="button" class="tb-crumb-btn" data-depth="-1">${esc(CAT_LABELS[state.tbCat])} (Root)</button>`,
      ];
      state.tbTrail.forEach((tid, idx) => {
        const meta = state.tagMeta.get(tid);
        const label = meta ? meta.name : tid;
        crumbs.push('<span class="tb-crumb-sep">&rsaquo;</span>');
        if (idx === state.tbTrail.length - 1) {
          crumbs.push(`<span class="tb-crumb-cur">${esc(label)}</span>`);
        } else {
          crumbs.push(`<button type="button" class="tb-crumb-btn" data-depth="${idx}">${esc(label)}</button>`);
        }
      });
      el.tbBreadcrumbs.innerHTML = crumbs.join('');
      el.tbBreadcrumbs.classList.remove('hidden');
      el.tbBreadcrumbs.querySelectorAll('.tb-crumb-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const depth = Number(btn.dataset.depth);
          state.tbTrail = depth < 0 ? [] : state.tbTrail.slice(0, depth + 1);
          renderTagBrowser();
        });
      });
    } else {
      el.tbBreadcrumbs.classList.add('hidden');
      el.tbBreadcrumbs.innerHTML = '';
    }

    // Gather candidate tag items
    let items = [];
    if (q) {
      const catFilter = state.tbCat === 'popular' || state.tbCat === 'all' ? 'all' : state.tbCat;
      items = searchTagsRanked(q, catFilter);
    } else if (state.tbCat === 'popular') {
      items = state.tagList
        .filter((t) => t.applicable)
        .map((t) => ({ t, cnt: counts.get(t.id) || 0 }))
        .sort((a, b) => (b.cnt - a.cnt) || a.t.name.localeCompare(b.t.name));
    } else if (state.tbCat === 'all') {
      items = state.tagList.map((t) => ({ t, cnt: counts.get(t.id) || 0 }));
    } else {
      // Tree category: show roots or children of current trail tip
      const curParent = state.tbTrail.length ? state.tbTrail[state.tbTrail.length - 1] : null;
      const ids = curParent
        ? state.tagChildren.get(curParent) || []
        : state.tagRootsByCat[state.tbCat] || [];
      items = ids
        .map((id) => state.tagMeta.get(id))
        .filter(Boolean)
        .map((t) => ({ t, cnt: counts.get(t.id) || 0 }));
    }

    if (state.tbHideEmpty) {
      items = items.filter((item) => {
        if (item.cnt > 0) return true;
        // Always keep already-selected tags visible
        return state.includeTags.includes(item.t.id) || state.excludeTags.includes(item.t.id);
      });
    }

    if (!q && state.tbCat !== 'popular') {
      if (state.tbSort === 'alpha') {
        items.sort((a, b) => a.t.name.localeCompare(b.t.name));
      } else {
        items.sort((a, b) => (b.cnt - a.cnt) || a.t.name.localeCompare(b.t.name));
      }
    } else if (q && state.tbSort === 'alpha') {
      items.sort((a, b) => a.t.name.localeCompare(b.t.name));
    }

    if (!items.length) {
      el.tbList.innerHTML = `<div class="tb-empty">No tags found${q ? ` matching "${esc(q)}"` : ''}. ${state.tbHideEmpty ? 'Try unchecking "Hide empty (0 VNs)".' : ''}</div>`;
      return;
    }

    const totalFound = items.length;
    const display = items.slice(0, 200);
    const showPath = Boolean(q) || state.tbCat === 'popular' || state.tbCat === 'all';

    el.tbList.innerHTML =
      display
        .map(({ t, cnt }) => {
          const isInc = state.includeTags.includes(t.id);
          const isExc = state.excludeTags.includes(t.id);
          const rowState = isInc ? 'state-inc' : isExc ? 'state-exc' : '';
          const kids = state.tagChildren.get(t.id) || [];
          const kidCount = state.tbHideEmpty
            ? kids.filter((cid) => (counts.get(cid) || 0) > 0).length
            : kids.length;
          const canDrill = kidCount > 0;
          const catLabel = CAT_LABELS[t.cat] || t.cat;

          return `
            <div class="tb-row ${rowState}" data-tid="${esc(t.id)}">
              <div class="tb-row-info">
                <div class="tb-row-head">
                  <button type="button" class="tb-tag-name ${canDrill ? 'drillable' : ''}" data-drill="${canDrill ? esc(t.id) : ''}" data-cat="${esc(t.cat)}">
                    ${esc(t.name)}
                  </button>
                  <span class="cat-badge cat-${esc(t.cat)}">${esc(catLabel)}</span>
                  ${!t.applicable ? `<span class="tb-meta-pill" title="Category container tag — matches all child tags">Category</span>` : ''}
                  ${t.aliases ? `<span class="tb-aliases">aka ${esc(t.aliases)}</span>` : ''}
                </div>
                ${showPath && t.path ? `<div class="tb-path">${esc(t.path)}</div>` : ''}
                ${t.desc ? `<div class="tb-desc">${esc(t.desc)}</div>` : ''}
              </div>
              <div class="tb-row-right">
                ${
                  canDrill
                    ? `<button type="button" class="tb-sub-btn" data-drill="${esc(t.id)}" data-cat="${esc(t.cat)}" title="Browse ${kidCount} subtags">&rsaquo; ${kidCount} subtag${kidCount === 1 ? '' : 's'}</button>`
                    : ''
                }
                <span class="tb-count" title="${cnt.toLocaleString()} MTL VNs">${cnt.toLocaleString()} VN${cnt === 1 ? '' : 's'}</span>
                <button type="button" class="tag-act-btn inc ${isInc ? 'active' : ''}" data-tid="${esc(t.id)}" data-act="include" title="Include tag">+</button>
                <button type="button" class="tag-act-btn exc ${isExc ? 'active' : ''}" data-tid="${esc(t.id)}" data-act="exclude" title="Exclude tag">&minus;</button>
              </div>
            </div>
          `;
        })
        .join('') +
      (totalFound > display.length
        ? `<div class="tb-more-note">Showing top ${display.length} of ${totalFound.toLocaleString()} tags — use search above to narrow further.</div>`
        : '');

    el.tbList.querySelectorAll('[data-drill]').forEach((btn) => {
      const tid = btn.dataset.drill;
      if (!tid) return;
      btn.addEventListener('click', () => {
        const cat = btn.dataset.cat;
        if (state.tbCat !== cat || state.tbQuery) {
          // Jump into that category's tree with the tag's primary ancestor chain as trail
          state.tbCat = cat;
          state.tbQuery = '';
          el.tbSearch.value = '';
          const trail = [tid];
          const seen = new Set([tid]);
          let cur = (state.tagMeta.get(tid) && state.tagMeta.get(tid).parents[0]) || null;
          while (cur && !seen.has(cur) && trail.length < 8) {
            seen.add(cur);
            trail.unshift(cur);
            const pm = state.tagMeta.get(cur);
            cur = pm ? pm.parents[0] : null;
          }
          state.tbTrail = trail;
          syncTagBrowserTabs();
        } else {
          state.tbTrail.push(tid);
        }
        el.tbList.scrollTop = 0;
        renderTagBrowser();
      });
    });

    el.tbList.querySelectorAll('.tag-act-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTagFilter(btn.dataset.tid, btn.dataset.act);
      });
    });
  }

  function setupTagBrowser() {
    el.browseTagsBtn.addEventListener('click', () => openTagBrowser());
    document.querySelectorAll('[data-open-cat]').forEach((btn) => {
      btn.addEventListener('click', () => openTagBrowser(btn.dataset.openCat));
    });

    el.tbClose.addEventListener('click', closeTagBrowser);
    el.tbDone.addEventListener('click', closeTagBrowser);
    el.tbModal.addEventListener('click', (e) => {
      if (e.target === el.tbModal) closeTagBrowser();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.tbOpen) closeTagBrowser();
    });

    el.tbModal.querySelectorAll('.tb-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.tbCat = tab.dataset.cat;
        state.tbTrail = [];
        syncTagBrowserTabs();
        el.tbList.scrollTop = 0;
        renderTagBrowser();
      });
    });

    let tbSearchTimer = null;
    el.tbSearch.addEventListener('input', () => {
      state.tbQuery = el.tbSearch.value;
      clearTimeout(tbSearchTimer);
      tbSearchTimer = setTimeout(() => {
        el.tbList.scrollTop = 0;
        renderTagBrowser();
      }, 90);
    });

    el.tbSort.addEventListener('change', () => {
      state.tbSort = el.tbSort.value;
      renderTagBrowser();
    });

    el.tbHideEmpty.addEventListener('change', () => {
      state.tbHideEmpty = el.tbHideEmpty.checked;
      renderTagBrowser();
    });

    el.tbClear.addEventListener('click', () => {
      if (!state.includeTags.length && !state.excludeTags.length) return;
      state.includeTags = [];
      state.excludeTags = [];
      renderActiveTags();
      applyFilters(true);
      renderTagBrowser();
    });
  }

  // Dropdown that allows several choices: click picks one, Ctrl/Cmd/Shift-click adds or removes.
  // The value is 'any' or the chosen option values joined by '|'.
  const msModel = (() => {
    const root = el.model;
    const btn = root.querySelector('.ms-btn');
    const panel = root.querySelector('.ms-panel');
    let opts = [];
    let cb = () => {};
    // Touch screens have no Ctrl key: there every tap toggles an option and a Done bar closes the list.
    const touch = window.matchMedia('(hover: none), (pointer: coarse)').matches;
    root.classList.toggle('touch', touch);
    const sel = () => (state.model === 'any' || !state.model ? [] : state.model.split('|'));
    const labelOf = (v) => (opts.find((o) => o.value === v) || { label: v.replace(/^(fam|mod):/, '') }).label.replace(/ \(\d[\d,]*\)$/, '');
    const open = (on) => {
      panel.classList.toggle('hidden', !on);
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    };
    function sync() {
      const s = sel();
      if (!s.length) btn.textContent = opts.length ? labelOf('any') : 'Any model';
      else if (s.length === 1) btn.textContent = labelOf(s[0]);
      else btn.textContent = `${s.length} models selected`;
      btn.title = s.length > 1 ? s.map(labelOf).join(', ') : touch ? 'Tap to choose several' : 'Click to choose; Ctrl-click to choose several';
      panel.querySelectorAll('.ms-opt').forEach((n) => {
        const on = s.length ? s.includes(n.dataset.v) : n.dataset.v === 'any';
        n.classList.toggle('on', on);
        n.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    function render() {
      let html = '';
      let group = null;
      for (const o of opts) {
        if (o.group !== group) {
          group = o.group;
          if (group) html += `<div class="ms-group">${esc(group)}</div>`;
        }
        html += `<div class="ms-opt${o.group ? ' ms-indent' : ''}" role="option" data-v="${esc(o.value)}">${esc(o.label)}</div>`;
      }
      if (touch) html += '<div class="ms-done" data-done="1">Done</div>';
      panel.innerHTML = html;
      sync();
    }
    btn.addEventListener('click', () => open(panel.classList.contains('hidden')));
    panel.addEventListener('click', (e) => {
      if (e.target.closest('.ms-done')) return open(false);
      const n = e.target.closest('.ms-opt');
      if (!n) return;
      const v = n.dataset.v;
      const multi = touch || e.ctrlKey || e.metaKey || e.shiftKey;
      let s = sel();
      if (multi && v !== 'any') {
        s = s.filter((x) => x !== 'known' && x !== 'unknown' || v === x);
        s = s.includes(v) ? s.filter((x) => x !== v) : [...s, v];
        if ((v === 'known' || v === 'unknown') && s.includes(v)) s = [v];
      } else {
        s = v === 'any' ? [] : [v];
      }
      const next = s.length ? s.join('|') : 'any';
      if (!multi || (touch && v === 'any')) open(false);
      if (next !== state.model) {
        state.model = next;
        sync();
        cb(next);
      }
    });
    document.addEventListener('click', (e) => {
      if (!root.contains(e.target)) open(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') open(false);
    });
    return {
      sync,
      setOptions(o) {
        opts = o;
        render();
      },
      ensure(value, label) {
        if (opts.some((o) => o.value === value)) return;
        opts.push({ value, label, group: 'Specific Models' });
        render();
      },
      onChange(f) {
        cb = f;
      },
    };
  })();

  // src: { stats, totalVns, platCounts } — from the full catalog or the first-page snapshot
  function populateDropdowns(src) {
    const catalog = src;
    const byLang = (catalog.stats && catalog.stats.byLang) || {};
    const sortedLangs = Object.entries(byLang).sort((a, b) => b[1] - a[1]);

    const langOpts = [
      ...sortedLangs.map(([code, cnt]) => `<option value="${esc(code)}">${esc(langName(code))} (${cnt.toLocaleString()})</option>`),
      `<option value="all">All Languages (${(catalog.totalVns || 0).toLocaleString()})</option>`,
    ];
    el.lang.innerHTML = langOpts.join('');
    if (state.lang !== 'all' && !byLang[state.lang]) {
      state.lang = byLang.en ? 'en' : sortedLangs[0] ? sortedLangs[0][0] : 'all';
    }

    // Model dropdown: known/unknown + families + top specific models
    const famStats = (catalog.stats && catalog.stats.modelFamilies) || {};
    const modStats = (catalog.stats && catalog.stats.models) || {};
    const sortedFams = Object.entries(famStats).sort((a, b) => b[1] - a[1]);
    const sortedMods = Object.entries(modStats).sort((a, b) => b[1] - a[1]);

    const modelOpts = [
      { value: 'any', label: 'Any model' },
      { value: 'known', label: 'Known model (any)' },
      { value: 'unknown', label: 'Unknown / untagged model' },
      ...sortedFams.map(([f, c]) => ({ value: `fam:${f}`, label: `${f} (${c.toLocaleString()})`, group: 'Model Families' })),
      ...sortedMods.map(([m, c]) => ({ value: `mod:${m}`, label: `${m} (${c.toLocaleString()})`, group: 'Specific Models' })),
    ];
    msModel.setOptions(modelOpts);

    const platCounts = catalog.platCounts || {};
    const sortedPlats = Object.entries(platCounts).sort((a, b) => b[1] - a[1]);
    el.platform.innerHTML = [
      '<option value="any">Any platform</option>',
      ...sortedPlats.map(
        ([pl, cnt]) => `<option value="${esc(pl)}">${esc(PLAT_LABELS[pl] || pl.toUpperCase())} (${cnt.toLocaleString()})</option>`
      ),
    ].join('');
  }

  function updateAdminBar() {
    el.adminBar.classList.toggle('hidden', !state.adminMode);
    const count = Object.keys(state.adminDrafts || {}).length;
    el.adminDraftCount.textContent =
      count === 0
        ? 'Click "+ Model" on any release to tag its AI model.'
        : `${count} release override${count > 1 ? 's' : ''} staged — copy JSON & commit to overrides/models.json on GitHub.`;
  }

  /* ==========================================================================
     JP ⇄ EN script reader
     Data: scripts/index.json (small, loaded with the page)
           scripts/<id>/meta.json (chapter + scene outline, loaded on open)
           scripts/<id>/cNN-KK.json (scenes in ~96 KB chunks, loaded on demand)
           (both published as .json.gz; see fetchScriptJson)
     Line tuple: [kind, speakerJP, japanese, speakerEN, english, note?]
       kind: n narration · d dialogue · c choice · u UI / system text · s date · h section label
     ========================================================================== */
  const ScriptReader = (() => {
    const LAYOUT_KEY = 'vndb_mtl_script_layout_v1';
    const WRAP_KEY = 'vndb_mtl_script_wrap_v1';
    const MAX_CORPUS_RESULTS = 400;
    const byId = new Map();
    const metaCache = new Map();
    const chapterCache = new Map();
    const r = {
      entry: null,
      meta: null,
      cmpEntry: null,
      cmpMeta: null,
      cmpMap: null,
      ch: 0,
      sec: 0,
      query: '',
      scope: 'section',
      layout: 'side',
      focusLine: 0,
      highlight: '',
      wrap: 'reflow',
      searchToken: 0,
    };
    let n = null;

    function nodes() {
      if (n) return n;
      n = {
        root: document.getElementById('script-reader'),
        cover: document.getElementById('sr-cover'),
        eyebrow: document.getElementById('sr-eyebrow'),
        title: document.getElementById('sr-title'),
        sub: document.getElementById('sr-sub'),
        copyLlm: document.getElementById('sr-copy-llm'),
        modeWrap: document.getElementById('sr-mode-wrap'),
        modeBtns: [...document.querySelectorAll('#script-reader [data-sr-mode]')],
        compareBar: document.getElementById('sr-compare-bar'),
        columns: document.getElementById('sr-columns'),
        close: document.getElementById('sr-close'),
        chapter: document.getElementById('sr-chapter'),
        section: document.getElementById('sr-section'),
        prev: document.getElementById('sr-prev'),
        next: document.getElementById('sr-next'),
        search: document.getElementById('sr-search'),
        scopeBtns: [...document.querySelectorAll('#script-reader [data-sr-scope]')],
        layoutBtns: [...document.querySelectorAll('#script-reader [data-sr-layout]')],
        wrapBtns: [...document.querySelectorAll('#script-reader [data-sr-wrap]')],
        status: document.getElementById('sr-status'),
        body: document.getElementById('sr-body'),
      };
      return n;
    }

    function setIndex(list) {
      byId.clear();
      state.scriptsByVid = new Map();
      state.scriptsByRid = new Map();
      const push = (map, key, s) => (map.get(key) || map.set(key, []).get(key)).push(s);
      for (const s of list || []) {
        if (!s || !s.id || !s.vid) continue;
        byId.set(s.id, s);
        for (const vid of scriptVids(s)) push(state.scriptsByVid, vid, s);
        for (const rid of s.releases || []) push(state.scriptsByRid, rid, s);
      }
    }

    async function fetchJson(url) {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
      return resp.json();
    }

    // Script files are published gzip-compressed (scripts/compress-scripts.mjs) to stay under
    // GitHub Pages' 1 GB limit; a local checkout serves the plain .json files instead.
    async function fetchScriptJson(rel) {
      let resp = await fetch(`scripts/${rel}.gz`);
      if (resp.status === 404) resp = await fetch(`scripts/${rel}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading scripts/${rel}`);
      const buf = new Uint8Array(await resp.arrayBuffer());
      // Decompress unless the server already did (gzip files start with 1f 8b)
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
      }
      return JSON.parse(new TextDecoder().decode(buf));
    }

    async function loadMeta(entry) {
      if (!metaCache.has(entry.id)) metaCache.set(entry.id, fetchScriptJson(`${entry.id}/meta.json`));
      return metaCache.get(entry.id);
    }

    // Where a scene lives: newer imports store scenes in ~96 KB chunk files (sec.f / sec.o),
    // older ones in one file per chapter.
    function secRefFor(meta, ci, si) {
      const ch = meta && meta.chapters[ci];
      const s = ch && ch.sections[si];
      if (!s) return { file: '', o: 0 };
      return s.f ? { file: s.f, o: s.o } : { file: ch.file, o: si };
    }

    function secRef(ci, si) {
      return secRefFor(r.meta, ci, si);
    }

    async function loadSectionFor(meta, ci, si) {
      const ref = secRefFor(meta, ci, si);
      if (!ref.file) return null;
      const data = await loadFile(ref.file);
      return data.sections[ref.o];
    }

    async function loadSection(ci, si) {
      return loadSectionFor(r.meta, ci, si);
    }

    function sectionStem(name) {
      return String(name || '')
        .toLowerCase()
        .replace(/\.[a-z0-9]{1,5}$/, '');
    }

    function buildCmpMap(metaB) {
      const byName = new Map();
      const byStem = new Map();
      (metaB.chapters || []).forEach((ch, ci) => {
        (ch.sections || []).forEach((s, si) => {
          const key = String(s.name || '').toLowerCase();
          if (key && !byName.has(key)) byName.set(key, { ci, si });
          const stem = sectionStem(s.name);
          if (stem) byStem.set(stem, byStem.has(stem) ? null : { ci, si });
        });
      });
      return { byName, byStem };
    }

    function matchSectionB(ci, si) {
      if (!r.cmpMeta || !r.cmpMap) return null;
      const secA = r.meta && r.meta.chapters[ci] && r.meta.chapters[ci].sections[si];
      if (!secA) return null;
      const key = String(secA.name || '').toLowerCase();
      if (r.cmpMap.byName.has(key)) return r.cmpMap.byName.get(key);
      const stemHit = r.cmpMap.byStem.get(sectionStem(secA.name));
      if (stemHit) return stemHit;
      // Positional fallback when chapter & section counts align
      const chB = r.cmpMeta.chapters[ci];
      if (chB && chB.sections && chB.sections[si]) return { ci, si };
      return null;
    }

    // Fetch the next scene's chunk in the background so "next" is instant on slow connections
    function prefetchNext() {
      const chs = r.meta.chapters;
      let ci = r.ch;
      let si = r.sec + 1;
      if (si >= chs[ci].sections.length) {
        ci += 1;
        si = 0;
      }
      if (ci >= chs.length) return;
      const files = [];
      const ref = secRef(ci, si);
      if (ref.file && !chapterCache.has(ref.file)) files.push(ref.file);
      if (r.cmpEntry && r.cmpMeta) {
        const hitB = matchSectionB(ci, si);
        if (hitB) {
          const refB = secRefFor(r.cmpMeta, hitB.ci, hitB.si);
          if (refB.file && !chapterCache.has(refB.file)) files.push(refB.file);
        }
      }
      if (!files.length) return;
      const run = () => files.forEach((f) => loadFile(f).catch(() => {}));
      if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 3000 });
      else setTimeout(run, 1200);
    }

    function loadFile(file) {
      if (!chapterCache.has(file)) {
        const p = fetchScriptJson(file).catch((err) => {
          chapterCache.delete(file);
          throw err;
        });
        chapterCache.set(file, p);
      }
      return chapterCache.get(file);
    }

    // ---- text formatting -------------------------------------------------
    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    function rubyize(html) {
      // 漢字《かんじ》 → <ruby>
      return html.replace(
        /([㐀-鿿豈-﫿々〆ァ-ヺー]+)《([^》<]{1,30})》/g,
        '<ruby>$1<rt>$2</rt></ruby>'
      );
    }

    function fmt(text, query) {
      const raw = String(text || '');
      if (!raw) return '';
      if (!query) return rubyize(esc(raw));
      const re = new RegExp(escapeRe(query), 'gi');
      let out = '';
      let last = 0;
      for (const m of raw.matchAll(re)) {
        out += rubyize(esc(raw.slice(last, m.index))) + `<mark>${esc(m[0])}</mark>`;
        last = m.index + m[0].length;
      }
      return out + rubyize(esc(raw.slice(last)));
    }

    function lineMatches(line, q) {
      if (!q) return true;
      const ql = q.toLowerCase();
      return (
        (line[2] && line[2].toLowerCase().includes(ql)) ||
        (line[4] && line[4].toLowerCase().includes(ql)) ||
        (line[1] && line[1].toLowerCase().includes(ql)) ||
        (line[3] && line[3].toLowerCase().includes(ql))
      );
    }

    const KIND_LABEL = { c: 'Choice', u: 'UI', s: 'Date' };

    function reflow(text, isJp) {
      if (!text || r.wrap === 'game') return text;
      return isJp ? text.replace(/\n+/g, '') : text.replace(/\s*\n\s*/g, ' ');
    }

    function lineHtml(line, num, q, extraAttr = '') {
      const [kind, spkJp, rawJp, spkEn, rawEn, note] = line;
      const jp = reflow(rawJp, true);
      const en = reflow(rawEn, false);
      if (kind === 'h') {
        return `<div class="sr-divider"><span>${fmt(jp || en, q)}</span></div>`;
      }
      const tag = KIND_LABEL[kind] ? `<span class="sr-kind">${KIND_LABEL[kind]}</span>` : '';
      const spk = (s) => (s ? `<div class="sr-spk${s[0] === '#' ? ' sr-spk-id' : ''}">${fmt(s, q)}</div>` : '');
      return `
        <div class="sr-line k-${esc(kind)}${num === r.focusLine ? ' sr-focus' : ''}" data-line="${num}" ${extraAttr}>
          <a class="sr-num" href="#" data-line-link="${num}" title="Copy a link to this line">${num}</a>
          <div class="sr-cell sr-jp" lang="ja">${tag}${spk(spkJp)}<div class="sr-text">${fmt(jp, q) || '<span class="sr-empty">—</span>'}</div></div>
          <div class="sr-cell sr-en" lang="en">${tag}${spk(spkEn)}<div class="sr-text">${fmt(en, q) || '<span class="sr-empty">(untranslated)</span>'}</div></div>
          ${note ? `<div class="sr-note">${esc(note)}</div>` : ''}
        </div>`;
    }

    // ---- side-by-side line alignment --------------------------------------
    function normJp(s) {
      return String(s || '')
        .replace(/《[^》]{1,30}》/g, '')
        .replace(/\[[^\]]{1,30}\]/g, '')
        .replace(/<[^>]{1,30}>/g, '')
        .replace(/[\s\u3000]+/g, '');
    }

    // Align two scripts' lines for the same scene by normalized Japanese text.
    // Patience-style unique anchors keep alignment locked even when one patch adds/splits boxes.
    function alignLines(rawA, rawB) {
      if (!rawB || !rawB.length) {
        return (rawA || []).map((line) => (line[0] === 'h' ? { h: line } : { a: [line], b: [] }));
      }
      const A = [];
      const headingsBefore = new Map();
      let pendingH = [];
      for (const l of rawA || []) {
        if (l[0] === 'h') pendingH.push(l);
        else {
          if (pendingH.length) {
            headingsBefore.set(A.length, pendingH);
            pendingH = [];
          }
          A.push(l);
        }
      }
      const trailingH = pendingH;
      const B = (rawB || []).filter((l) => l[0] !== 'h');
      const kA = A.map((l) => normJp(l[2]));
      const kB = B.map((l) => normJp(l[2]));

      const cA = new Map();
      const cB = new Map();
      kA.forEach((k, i) => {
        if (k) cA.set(k, cA.has(k) ? -1 : i);
      });
      kB.forEach((k, j) => {
        if (k) cB.set(k, cB.has(k) ? -1 : j);
      });
      const pairs = [];
      for (const [k, i] of cA) {
        if (i >= 0 && cB.get(k) >= 0) pairs.push([i, cB.get(k)]);
      }
      pairs.sort((x, y) => x[0] - y[0]);

      // Longest Increasing Subsequence on B indices
      const tails = [];
      const prev = new Array(pairs.length).fill(-1);
      const tailIdx = [];
      for (let idx = 0; idx < pairs.length; idx++) {
        const j = pairs[idx][1];
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (tails[mid] < j) lo = mid + 1;
          else hi = mid;
        }
        tails[lo] = j;
        tailIdx[lo] = idx;
        if (lo > 0) prev[idx] = tailIdx[lo - 1];
      }
      const anchors = [];
      for (let cur = tailIdx[tails.length - 1]; cur !== undefined && cur >= 0; cur = prev[cur]) {
        anchors.push(pairs[cur]);
      }
      anchors.reverse();
      anchors.push([A.length, B.length]);

      const out = [];
      const flushHeadings = (idx) => {
        const hs = headingsBefore.get(idx);
        if (hs) {
          hs.forEach((h) => out.push({ h }));
          headingsBefore.delete(idx);
        }
      };
      let ai = 0;
      let bi = 0;
      for (const [ta, tb] of anchors) {
        while (ai < ta || bi < tb) {
          if (ai < ta && bi < tb) {
            if (kA[ai] === kB[bi]) {
              flushHeadings(ai);
              out.push({ a: [A[ai]], b: [B[bi]] });
              ai += 1;
              bi += 1;
              continue;
            }
            if (bi + 1 < tb && kA[ai] && kA[ai] === kB[bi] + kB[bi + 1]) {
              flushHeadings(ai);
              out.push({ a: [A[ai]], b: [B[bi], B[bi + 1]] });
              ai += 1;
              bi += 2;
              continue;
            }
            if (ai + 1 < ta && kB[bi] && kA[ai] + kA[ai + 1] === kB[bi]) {
              flushHeadings(ai);
              out.push({ a: [A[ai], A[ai + 1]], b: [B[bi]] });
              ai += 2;
              bi += 1;
              continue;
            }
            let foundA = -1;
            let foundB = -1;
            for (let d = 1; d <= 6 && bi + d < tb; d++) {
              if (kA[ai] && kA[ai] === kB[bi + d]) {
                foundB = d;
                break;
              }
            }
            for (let d = 1; d <= 6 && ai + d < ta; d++) {
              if (kB[bi] && kA[ai + d] === kB[bi]) {
                foundA = d;
                break;
              }
            }
            if (foundB > 0 && (foundA < 0 || foundB <= foundA)) {
              out.push({ a: [], b: [B[bi]] });
              bi += 1;
              continue;
            }
            if (foundA > 0) {
              flushHeadings(ai);
              out.push({ a: [A[ai]], b: [] });
              ai += 1;
              continue;
            }
            if (ta - ai === tb - bi) {
              flushHeadings(ai);
              out.push({ a: [A[ai]], b: [B[bi]] });
              ai += 1;
              bi += 1;
              continue;
            }
            if (ta - ai > tb - bi) {
              flushHeadings(ai);
              out.push({ a: [A[ai]], b: [] });
              ai += 1;
            } else {
              out.push({ a: [], b: [B[bi]] });
              bi += 1;
            }
          } else if (ai < ta) {
            flushHeadings(ai);
            out.push({ a: [A[ai]], b: [] });
            ai += 1;
          } else {
            out.push({ a: [], b: [B[bi]] });
            bi += 1;
          }
        }
        if (ta < A.length) {
          flushHeadings(ta);
          out.push({ a: [A[ta]], b: [B[tb]] });
          ai = ta + 1;
          bi = tb + 1;
        }
      }
      trailingH.forEach((h) => out.push({ h }));
      return out;
    }

    function cmpRowMatches(row, q) {
      if (!q) return true;
      if (row.h) return false;
      return row.a.some((l) => lineMatches(l, q)) || row.b.some((l) => lineMatches(l, q));
    }

    function compareRowHtml(row, num, q, labelA, labelB, extraAttr = '') {
      if (row.h) {
        const [, , rawJp, , rawEn] = row.h;
        return `<div class="sr-divider"><span>${fmt(reflow(rawJp, true) || reflow(rawEn, false), q)}</span></div>`;
      }
      const jpLines = row.a.length ? row.a : row.b;
      const kind = (jpLines[0] && jpLines[0][0]) || 'n';
      const tag = KIND_LABEL[kind] ? `<span class="sr-kind">${KIND_LABEL[kind]}</span>` : '';
      const spk = (s) => (s ? `<div class="sr-spk${s[0] === '#' ? ' sr-spk-id' : ''}">${fmt(s, q)}</div>` : '');
      const renderJpLines = (lines) =>
        lines
          .map(
            (l) =>
              `<div class="sr-sub-line">${spk(l[1])}<div class="sr-text">${fmt(reflow(l[2], true), q) || '<span class="sr-empty">—</span>'}</div></div>`
          )
          .join('');
      const renderEnLines = (lines) => {
        if (!lines.length) return '<div class="sr-text"><span class="sr-empty">(not in this script)</span></div>';
        return lines
          .map(
            (l) =>
              `<div class="sr-sub-line">${spk(l[3])}<div class="sr-text">${fmt(reflow(l[4], false), q) || '<span class="sr-empty">(untranslated)</span>'}</div></div>`
          )
          .join('');
      };
      const notes = [];
      for (const l of row.a) if (l[5]) notes.push(`${labelA}: ${l[5]}`);
      for (const l of row.b) if (l[5]) notes.push(`${labelB}: ${l[5]}`);
      const onlyOne = !row.a.length || !row.b.length;
      return `
        <div class="sr-line k-${esc(kind)}${onlyOne ? ' sr-only-one' : ''}${num === r.focusLine ? ' sr-focus' : ''}" data-line="${num}" ${extraAttr}>
          <a class="sr-num" href="#" data-line-link="${num}" title="Copy a link to this line">${num}</a>
          <div class="sr-cell sr-jp" lang="ja">${tag}${renderJpLines(jpLines)}</div>
          <div class="sr-cell sr-en sr-en-a" lang="en"><div class="sr-cell-label"><i class="sr-dot sr-dot-a"></i>${esc(labelA)}</div>${tag}${renderEnLines(row.a)}</div>
          <div class="sr-cell sr-en sr-en-b" lang="en"><div class="sr-cell-label"><i class="sr-dot sr-dot-b"></i>${esc(labelB)}</div>${tag}${renderEnLines(row.b)}</div>
          ${notes.length ? `<div class="sr-note">${esc(notes.join(' · '))}</div>` : ''}
        </div>`;
    }

    function renderColumns() {
      const x = nodes();
      if (!r.cmpEntry) {
        x.columns.innerHTML = '<span></span><span>Japanese</span><span>English</span>';
        return;
      }
      const vn = state.vns.find((v) => v.id === r.entry.vid);
      const labelA = scriptShortLabel(r.entry, vn);
      const labelB = scriptShortLabel(r.cmpEntry, vn);
      const relA = (r.entry.releases || [])[0];
      const relB = (r.cmpEntry.releases || [])[0];
      const tagA = relA && relA !== labelA ? ` <span class="sr-col-tag">${esc(relA)}</span>` : '';
      const tagB = relB && relB !== labelB ? ` <span class="sr-col-tag">${esc(relB)}</span>` : '';
      x.columns.innerHTML = `
        <span></span>
        <span>Japanese</span>
        <span class="sr-col-head" title="${esc(r.entry.title || labelA)}"><i class="sr-dot sr-dot-a"></i>${esc(labelA)}${tagA}</span>
        <span class="sr-col-head" title="${esc(r.cmpEntry.title || labelB)}"><i class="sr-dot sr-dot-b"></i>${esc(labelB)}${tagB}</span>
      `;
    }

    // ---- rendering ---------------------------------------------------------
    function fillChapterSelect() {
      const x = nodes();
      x.chapter.innerHTML = r.meta.chapters
        .map((c, i) => `<option value="${i}">${esc(c.name)} · ${c.lines.toLocaleString()} lines</option>`)
        .join('');
      x.chapter.value = String(r.ch);
    }

    function fillSectionSelect() {
      const x = nodes();
      const secs = r.meta.chapters[r.ch].sections;
      x.section.innerHTML = secs
        .map((s, i) => `<option value="${i}">${esc(s.name)} · ${s.lines.toLocaleString()}</option>`)
        .join('');
      x.section.value = String(r.sec);
      x.section.disabled = secs.length <= 1;
      updateStepButtons();
    }

    function flatPos() {
      let pos = 0;
      for (let i = 0; i < r.ch; i++) pos += r.meta.chapters[i].sections.length;
      return pos + r.sec;
    }
    function flatTotal() {
      return r.meta.chapters.reduce((a, c) => a + c.sections.length, 0);
    }
    function updateStepButtons() {
      const x = nodes();
      const pos = flatPos();
      x.prev.disabled = pos <= 0;
      x.next.disabled = pos >= flatTotal() - 1;
    }

    function step(delta) {
      const chs = r.meta.chapters;
      let ch = r.ch;
      let sec = r.sec + delta;
      while (sec < 0 && ch > 0) {
        ch -= 1;
        sec += chs[ch].sections.length;
      }
      while (sec >= chs[ch].sections.length && ch < chs.length - 1) {
        sec -= chs[ch].sections.length;
        ch += 1;
      }
      if (sec < 0 || sec >= chs[ch].sections.length) return;
      goTo(ch, sec, 0, true);
    }

    async function goTo(ch, sec, line = 0, scrollTop = false) {
      const chapterChanged = ch !== r.ch;
      r.ch = ch;
      r.sec = sec;
      r.focusLine = line;
      if (chapterChanged || nodes().chapter.value !== String(ch)) {
        nodes().chapter.value = String(ch);
      }
      fillSectionSelect();
      if (r.scope === 'all' && r.query) {
        // jumping from a whole-script result shows the scene in full, keeping the term highlighted
        r.highlight = r.query.trim();
        r.query = '';
        nodes().search.value = '';
        setScope('section', false);
      } else {
        r.highlight = '';
      }
      await renderSection(scrollTop);
      writeHash();
    }

    async function renderSection(scrollTop) {
      const x = nodes();
      const chMeta = r.meta.chapters[r.ch];
      x.body.innerHTML = '<div class="sr-loading">Loading script…</div>';
      const cmpId = r.cmpEntry ? r.cmpEntry.id : '';
      const want = `${r.entry.id}:${cmpId}:${r.ch}:${r.sec}`;
      let section;
      let sectionB = null;
      let hasMatchB = false;
      try {
        if (r.cmpEntry && r.cmpMeta) {
          const hitB = matchSectionB(r.ch, r.sec);
          hasMatchB = Boolean(hitB);
          [section, sectionB] = await Promise.all([
            loadSection(r.ch, r.sec),
            hitB ? loadSectionFor(r.cmpMeta, hitB.ci, hitB.si).catch(() => null) : Promise.resolve(null),
          ]);
        } else {
          section = await loadSection(r.ch, r.sec);
        }
      } catch (err) {
        x.body.innerHTML = `<div class="sr-loading">Could not load this scene (${esc(err.message)}).</div>`;
        return;
      }
      const nowCmpId = r.cmpEntry ? r.cmpEntry.id : '';
      if (!r.entry || want !== `${r.entry.id}:${nowCmpId}:${r.ch}:${r.sec}`) return;
      if (!section) return;
      prefetchNext();
      const q = r.query.trim();
      const hl = q || r.highlight;
      let num = 0;
      let shown = 0;
      const html = [];

      if (r.cmpEntry) {
        const vn = state.vns.find((v) => v.id === r.entry.vid);
        const labelA = scriptShortLabel(r.entry, vn);
        const labelB = scriptShortLabel(r.cmpEntry, vn);
        const rows = alignLines(section.lines, sectionB ? sectionB.lines : null);
        for (const row of rows) {
          if (!row.h) num += 1;
          if (q && !cmpRowMatches(row, q)) continue;
          if (!row.h) shown += 1;
          html.push(compareRowHtml(row, row.h ? 0 : num, hl, labelA, labelB));
        }
        x.body.innerHTML =
          html.join('') ||
          `<div class="sr-loading">No lines in this scene match “${esc(q)}”. Try <button type="button" class="link-inline" data-sr-search-all>searching the whole script</button>.</div>`;
        const bNote = !hasMatchB || !sectionB ? ` · not in ${labelB}` : '';
        x.status.textContent = q
          ? `${shown.toLocaleString()} of ${num.toLocaleString()} aligned lines in this scene match`
          : `${chMeta.name} › ${section.name} · ${num.toLocaleString()} aligned lines${bNote}`;
      } else {
        for (const line of section.lines) {
          if (line[0] !== 'h') num += 1;
          if (q && (line[0] === 'h' || !lineMatches(line, q))) continue;
          if (line[0] !== 'h') shown += 1;
          html.push(lineHtml(line, line[0] === 'h' ? 0 : num, hl));
        }
        x.body.innerHTML =
          html.join('') ||
          `<div class="sr-loading">No lines in this scene match “${esc(q)}”. Try <button type="button" class="link-inline" data-sr-search-all>searching the whole script</button>.</div>`;
        x.status.textContent = q
          ? `${shown.toLocaleString()} of ${num.toLocaleString()} lines in this scene match`
          : `${chMeta.name} › ${section.name} · ${num.toLocaleString()} lines`;
      }
      const focus = r.focusLine ? x.body.querySelector(`.sr-line[data-line="${r.focusLine}"]`) : null;
      if (focus) focus.scrollIntoView({ block: 'center' });
      else if (scrollTop) x.body.scrollTop = 0;
    }

    async function runCorpusSearch() {
      const x = nodes();
      const q = r.query.trim();
      const token = ++r.searchToken;
      if (!q) {
        renderSection(true);
        return;
      }
      if (q.length < 2) {
        x.status.textContent = 'Type at least 2 characters to search the whole script.';
        return;
      }
      const results = [];
      let total = 0;
      const isCmp = Boolean(r.cmpEntry && r.cmpMeta);
      const vn = state.vns.find((v) => v.id === r.entry.vid);
      const labelA = isCmp ? scriptShortLabel(r.entry, vn) : '';
      const labelB = isCmp ? scriptShortLabel(r.cmpEntry, vn) : '';
      x.body.innerHTML = '<div class="sr-loading">Searching…</div>';

      // Group scenes by the file they live in, in reading order, so each file is fetched once
      const groups = [];
      r.meta.chapters.forEach((ch, ci) => {
        ch.sections.forEach((_, si) => {
          const ref = secRef(ci, si);
          const last = groups[groups.length - 1];
          if (last && last.file === ref.file && last.ci === ci) last.items.push({ si, o: ref.o });
          else groups.push({ ci, file: ref.file, items: [{ si, o: ref.o }] });
        });
      });

      const paint = (final) => {
        const summary = total
          ? `${total.toLocaleString()} matching line${total > 1 ? 's' : ''} in the whole script${total > results.length ? ` · showing the first ${results.length}` : ''}`
          : `No lines match “${q}”`;
        if (final) x.status.textContent = total ? summary : `${summary}.`;
        if (!results.length) {
          if (final) x.body.innerHTML = '';
          return;
        }
        let lastKey = '';
        x.body.innerHTML = results
          .map((res) => {
            const key = `${res.ci}:${res.si}`;
            const head =
              key !== lastKey
                ? `<div class="sr-divider sr-result-head"><span>${esc(r.meta.chapters[res.ci].name)} › ${esc(res.sec)}</span></div>`
                : '';
            lastKey = key;
            const attr = `data-jump="${res.ci}:${res.si}:${res.num}" title="Open this line in its scene"`;
            return head + (isCmp ? compareRowHtml(res.row, res.num, q, labelA, labelB, attr) : lineHtml(res.line, res.num, q, attr));
          })
          .join('');
      };

      // Results are shown as they are found, so slow connections see matches early
      let painted = 0;
      let lastPaint = 0;
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        const pct = Math.floor((gi / groups.length) * 100);
        x.status.textContent = `Searching ${r.meta.chapters[g.ci].name} · ${pct}%${total ? ` · ${total.toLocaleString()} found so far` : ''}…`;
        let data;
        try {
          data = await loadFile(g.file);
        } catch {
          continue;
        }
        if (token !== r.searchToken) return; // superseded
        for (const { si, o } of g.items) {
          const s = data.sections[o];
          if (!s) continue;
          if (isCmp) {
            const hitB = matchSectionB(g.ci, si);
            let sB = null;
            if (hitB) {
              try {
                sB = await loadSectionFor(r.cmpMeta, hitB.ci, hitB.si);
              } catch {
                sB = null;
              }
              if (token !== r.searchToken) return;
            }
            const rows = alignLines(s.lines, sB ? sB.lines : null);
            let num = 0;
            for (const row of rows) {
              if (row.h) continue;
              num += 1;
              if (!cmpRowMatches(row, q)) continue;
              total += 1;
              if (results.length < MAX_CORPUS_RESULTS) results.push({ ci: g.ci, si, num, row, sec: s.name });
            }
          } else {
            let num = 0;
            for (const line of s.lines) {
              if (line[0] === 'h') continue;
              num += 1;
              if (!lineMatches(line, q)) continue;
              total += 1;
              if (results.length < MAX_CORPUS_RESULTS) results.push({ ci: g.ci, si, num, line, sec: s.name });
            }
          }
        }
        const now = Date.now();
        if (results.length > painted && now - lastPaint > 700) {
          const first = painted === 0;
          paint(false);
          if (first) x.body.scrollTop = 0;
          painted = results.length;
          lastPaint = now;
        }
      }
      if (token !== r.searchToken) return;
      const firstPaint = painted === 0;
      paint(true);
      if (firstPaint) x.body.scrollTop = 0;
    }

    function runSearch() {
      if (r.scope === 'all') runCorpusSearch();
      else {
        r.searchToken += 1;
        renderSection(true);
      }
      writeHash();
    }

    function setScope(scope, rerun = true) {
      r.scope = scope;
      nodes().scopeBtns.forEach((b) => b.classList.toggle('active', b.dataset.srScope === scope));
      if (rerun) runSearch();
    }

    function setLayout(layout) {
      r.layout = layout === 'stack' ? 'stack' : 'side';
      const x = nodes();
      x.root.classList.toggle('sr-stacked', r.layout === 'stack');
      x.layoutBtns.forEach((b) => b.classList.toggle('active', b.dataset.srLayout === r.layout));
      try {
        localStorage.setItem(LAYOUT_KEY, r.layout);
      } catch {
        // ignore storage errors
      }
    }

    function setWrap(wrap, rerender = true) {
      r.wrap = wrap === 'game' ? 'game' : 'reflow';
      nodes().wrapBtns.forEach((b) => b.classList.toggle('active', b.dataset.srWrap === r.wrap));
      try {
        localStorage.setItem(WRAP_KEY, r.wrap);
      } catch {
        // ignore storage errors
      }
      if (rerender && r.entry) runSearch();
    }

    // ---- header ------------------------------------------------------------
    function renderCompareBar(vn, siblings) {
      const x = nodes();
      if (!r.cmpEntry) {
        x.compareBar.classList.add('hidden');
        x.compareBar.innerHTML = '';
        return;
      }
      const sideHtml = (entry, which) => {
        const dotCls = which === 'a' ? 'sr-dot-a' : 'sr-dot-b';
        const label = scriptShortLabel(entry, vn);
        const models = scriptModels(entry, vn)
          .map((m) => `<span class="model-badge model-badge-static">${esc(m)}</span>`)
          .join('');
        const rels = (entry.releases || [])
          .map((rid) => `<a href="https://vndb.org/${esc(rid)}" target="_blank" rel="noopener">${esc(rid)}</a>`)
          .join(', ');
        const picker =
          siblings.length > 2
            ? `<select class="tg-select sr-cmp-select" data-cmp-side="${which}" aria-label="Translation ${which.toUpperCase()}">${siblings
                .map((sc) => `<option value="${esc(sc.id)}"${sc.id === entry.id ? ' selected' : ''}>${esc(scriptShortLabel(sc, vn))}</option>`)
                .join('')}</select>`
            : `<span class="sr-cmp-name" title="${esc(entry.title || label)}">${esc(label)}</span>`;
        const lines = entry.lines ? `<span class="sr-cmp-meta">${entry.lines.toLocaleString()} lines</span>` : '';
        return `<div class="sr-cmp-side sr-cmp-${which}"><i class="sr-dot ${dotCls}"></i>${picker}${rels ? `<span>${rels}</span>` : ''}${models}${lines}</div>`;
      };
      x.compareBar.innerHTML = `
        ${sideHtml(r.entry, 'a')}
        <button type="button" class="sr-cmp-swap" data-cmp-swap title="Swap left and right translations" aria-label="Swap left and right translations">⇄</button>
        ${sideHtml(r.cmpEntry, 'b')}
      `;
      x.compareBar.classList.remove('hidden');
    }

    function renderHeader() {
      const x = nodes();
      const e = r.entry;
      const vn = state.vns.find((v) => v.id === e.vid);
      const siblings = localScriptsForVid(e.vid);
      const isCmp = Boolean(r.cmpEntry);

      x.root.classList.toggle('sr-compare', isCmp);
      x.eyebrow.textContent = isCmp ? 'Compare translations' : 'Japanese ⇄ English script';
      x.title.textContent = isCmp ? (vn && vn.t) || e.title || e.id : e.title || (vn && vn.t) || e.id;

      x.modeWrap.classList.toggle('hidden', siblings.length < 2);
      x.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.srMode === (isCmp ? 'compare' : 'single')));

      const img = vn && coverUrl(vn.img, vn.nt);
      const nsfw = vn && ((vn.sx || 0) >= 1 || (vn.vl || 0) >= 1);
      x.cover.classList.toggle('hidden', !img);
      x.cover.classList.toggle('blurred', Boolean(state.blurNsfw && nsfw));
      if (img) x.cover.src = img;

      if (isCmp) {
        x.sub.innerHTML = [
          `<a href="https://vndb.org/${esc(e.vid)}" target="_blank" rel="noopener">${esc(e.vid)}</a>`,
          `<span>${r.meta.chapters.length} chapters · aligned by Japanese line</span>`,
        ].join('');
        renderCompareBar(vn, siblings);
      } else {
        const models = scriptModels(e, vn);
        const rels = (e.releases || [])
          .map((rid) => `<a href="https://vndb.org/${esc(rid)}" target="_blank" rel="noopener">${esc(rid)}</a>`)
          .join(', ');
        x.sub.innerHTML = [
          `<span>${e.lines.toLocaleString()} lines · ${r.meta.chapters.length} chapters</span>`,
          `<a href="https://vndb.org/${esc(e.vid)}" target="_blank" rel="noopener">${esc(e.vid)}</a>`,
          rels ? `<span>English from ${rels}</span>` : '',
          e.added ? `<span title="When this script text was added to the site${e.updated && e.updated !== e.added ? `; last re-imported ${esc(e.updated)}` : ''}. Compare with the game's patch/release date.">Script added ${esc(e.added)}${e.updated && e.updated !== e.added ? ` · updated ${esc(e.updated)}` : ''}</span>` : '',
          models.map((m) => `<span class="model-badge model-badge-static">${esc(m)}</span>`).join(''),
          e.note ? `<span class="sr-head-note">${esc(e.note)}</span>` : '',
        ]
          .filter(Boolean)
          .join('');
        renderCompareBar(vn, siblings);
      }
      renderColumns();
    }

    // ---- open / close / url -------------------------------------------------
    function writeHash() {
      if (!r.entry) return;
      const p = new URLSearchParams();
      p.set('script', r.entry.id);
      if (r.cmpEntry) p.set('cmp', r.cmpEntry.id);
      p.set('c', String(r.ch + 1));
      p.set('s', String(r.sec + 1));
      if (r.focusLine) p.set('l', String(r.focusLine));
      if (r.query.trim()) {
        p.set('q', r.query.trim());
        if (r.scope === 'all') p.set('in', 'all');
      }
      history.replaceState(null, '', `${location.pathname}${location.search}#${p.toString()}`);
    }

    function parseHash() {
      const h = location.hash.replace(/^#/, '');
      if (!h.includes('script=')) return null;
      const p = new URLSearchParams(h);
      return {
        id: p.get('script'),
        cmp: p.get('cmp') || '',
        ch: Math.max(0, (Number(p.get('c')) || 1) - 1),
        sec: Math.max(0, (Number(p.get('s')) || 1) - 1),
        line: Math.max(0, Number(p.get('l')) || 0),
        q: p.get('q') || '',
        scope: p.get('in') === 'all' ? 'all' : 'section',
      };
    }

    async function open(id, pos = {}) {
      if (pos && pos.cmp && pos.cmp !== id) {
        return openCompare(id, pos.cmp, pos);
      }
      const entry = byId.get(id);
      if (!entry) return;
      if (entry.url) {
        // externally hosted script (old #script= links): hand over to the translators' site
        location.assign(entry.url);
        return;
      }
      const x = nodes();
      r.entry = entry;
      r.cmpEntry = null;
      r.cmpMeta = null;
      r.cmpMap = null;
      r.query = '';
      r.highlight = '';
      x.search.value = '';
      setScope('section', false);
      x.root.classList.remove('hidden', 'sr-compare');
      x.compareBar.classList.add('hidden');
      document.body.classList.add('sr-open');
      x.title.textContent = entry.title || entry.id;
      x.sub.textContent = 'Loading…';
      x.body.innerHTML = '<div class="sr-loading">Loading script…</div>';
      try {
        r.meta = await loadMeta(entry);
      } catch (err) {
        x.body.innerHTML = `<div class="sr-loading">Could not load this script (${esc(err.message)}).</div>`;
        return;
      }
      r.ch = Math.min(pos.ch || 0, r.meta.chapters.length - 1);
      r.sec = Math.min(pos.sec || 0, r.meta.chapters[r.ch].sections.length - 1);
      r.focusLine = pos.line || 0;
      renderHeader();
      fillChapterSelect();
      fillSectionSelect();
      if (pos.q) {
        r.query = pos.q;
        x.search.value = pos.q;
        setScope(pos.scope || 'section', false);
      }
      if (r.query && r.scope === 'all') await runCorpusSearch();
      else await renderSection(true);
      writeHash();
      x.search.focus({ preventScroll: true });
    }

    async function openCompare(idA, idB, pos = {}) {
      const entryA = byId.get(idA);
      const entryB = byId.get(idB);
      if (!entryA || entryA.url) return;
      if (!entryB || entryB.url || entryA.id === entryB.id) {
        return open(idA, { ...pos, cmp: '' });
      }
      const x = nodes();
      r.entry = entryA;
      r.cmpEntry = entryB;
      r.cmpMeta = null;
      r.cmpMap = null;
      r.query = '';
      r.highlight = '';
      x.search.value = '';
      setScope('section', false);
      x.root.classList.remove('hidden');
      x.root.classList.add('sr-compare');
      document.body.classList.add('sr-open');
      const vn = state.vns.find((v) => v.id === entryA.vid);
      x.eyebrow.textContent = 'Compare translations';
      x.title.textContent = (vn && vn.t) || entryA.title || entryA.id;
      x.sub.textContent = 'Loading scripts…';
      x.body.innerHTML = '<div class="sr-loading">Loading both scripts…</div>';
      try {
        const [metaA, metaB] = await Promise.all([loadMeta(entryA), loadMeta(entryB)]);
        r.meta = metaA;
        r.cmpMeta = metaB;
        r.cmpMap = buildCmpMap(metaB);
      } catch (err) {
        x.body.innerHTML = `<div class="sr-loading">Could not load scripts (${esc(err.message)}).</div>`;
        return;
      }
      r.ch = Math.min(pos.ch || 0, r.meta.chapters.length - 1);
      r.sec = Math.min(pos.sec || 0, r.meta.chapters[r.ch].sections.length - 1);
      r.focusLine = pos.line || 0;
      renderHeader();
      fillChapterSelect();
      fillSectionSelect();
      if (pos.q) {
        r.query = pos.q;
        x.search.value = pos.q;
        setScope(pos.scope || 'section', false);
      }
      if (r.query && r.scope === 'all') await runCorpusSearch();
      else await renderSection(true);
      writeHash();
      x.search.focus({ preventScroll: true });
    }

    async function setMode(mode) {
      if (!r.entry) return;
      const pos = { ch: r.ch, sec: r.sec, line: r.focusLine, q: r.query, scope: r.scope };
      if (mode === 'compare') {
        if (r.cmpEntry) return;
        const siblings = localScriptsForVid(r.entry.vid).filter((sc) => sc.id !== r.entry.id);
        if (!siblings.length) return;
        await openCompare(r.entry.id, siblings[0].id, pos);
      } else {
        if (!r.cmpEntry) return;
        await open(r.entry.id, pos);
      }
    }

    async function swapCompare() {
      if (!r.entry || !r.cmpEntry) return;
      const hitB = matchSectionB(r.ch, r.sec);
      const pos = {
        ch: hitB ? hitB.ci : 0,
        sec: hitB ? hitB.si : 0,
        line: 0,
        q: r.query,
        scope: r.scope,
      };
      await openCompare(r.cmpEntry.id, r.entry.id, pos);
    }

    async function pickCompareSide(which, newId) {
      if (!r.entry || !r.cmpEntry || !newId) return;
      const curA = r.entry.id;
      const curB = r.cmpEntry.id;
      if (which === 'a') {
        if (newId === curA) return;
        const nextB = newId === curB ? curA : curB;
        await openCompare(newId, nextB, { ch: 0, sec: 0, q: r.query, scope: r.scope });
      } else {
        if (newId === curB) return;
        const nextA = newId === curA ? curB : curA;
        await openCompare(nextA, newId, { ch: r.ch, sec: r.sec, q: r.query, scope: r.scope });
      }
    }

    function close() {
      const x = nodes();
      r.searchToken += 1;
      r.entry = null;
      r.cmpEntry = null;
      r.cmpMeta = null;
      r.cmpMap = null;
      x.root.classList.add('hidden');
      x.root.classList.remove('sr-compare');
      x.compareBar.classList.add('hidden');
      document.body.classList.remove('sr-open');
      history.replaceState(null, '', `${location.pathname}${location.search}`);
    }

    function isOpen() {
      return Boolean(r.entry);
    }

    // The pre-built packet for what is open now, and a short prompt with its link as a fallback
    function llmPacket() {
      if (!r.entry) return null;
      const base = new URL('.', location.href).href.replace(/\/+$/, '');
      const vn = state.vns.find((v) => v.id === r.entry.vid);
      const title = (vn && vn.t) || r.entry.title || r.entry.id;
      if (r.cmpEntry) {
        const url = `${base}/scripts/compare/${encodeURIComponent(r.entry.id)}__${encodeURIComponent(r.cmpEntry.id)}.txt`;
        return { url, prompt: `Fetch ${url}, read it to the end, and compare the two English translations of "${title}" as its task section describes.` };
      }
      const url = `${base}/scripts/${encodeURIComponent(r.entry.id)}/eval.txt`;
      return { url, prompt: `Fetch ${url}, read it to the end, and evaluate the English translation of "${title}" as its task section describes.` };
    }

    async function fetchPacket(url) {
      const resp = await fetch(url);
      const text = resp.ok ? await resp.text() : '';
      if (!text.startsWith('# Task')) throw new Error(`No eval packet at ${url}`);
      return text;
    }

    // Copies text that is still loading. Safari only allows this when the write starts within the
    // click itself, so the promise goes to the clipboard; browsers without support wait for the text.
    async function copyWhenReady(textPromise) {
      if (window.ClipboardItem && navigator.clipboard.write) {
        try {
          const blob = textPromise.then((t) => new Blob([t], { type: 'text/plain' }));
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
          return;
        } catch {
          // fall through: writeText below, or the caller handles the failed download
        }
      }
      await navigator.clipboard.writeText(await textPromise);
    }

    function wire() {
      const x = nodes();
      try {
        setLayout(localStorage.getItem(LAYOUT_KEY) || (window.innerWidth < 760 ? 'stack' : 'side'));
      } catch {
        setLayout(window.innerWidth < 760 ? 'stack' : 'side');
      }
      let savedWrap = 'reflow';
      try {
        savedWrap = localStorage.getItem(WRAP_KEY) || 'reflow';
      } catch {
        // ignore storage errors
      }
      setWrap(savedWrap, false);
      x.wrapBtns.forEach((b) => b.addEventListener('click', () => setWrap(b.dataset.srWrap)));
      x.close.addEventListener('click', close);
      if (x.copyLlm) {
        let copyTimer = null;
        x.copyLlm.addEventListener('click', async () => {
          const packet = llmPacket();
          if (!packet) return;
          const label = x.copyLlm.querySelector('span');
          const show = (text, copied) => {
            x.copyLlm.classList.toggle('copied', copied);
            if (label) label.textContent = text;
            clearTimeout(copyTimer);
            if (copied) copyTimer = setTimeout(() => show('Copy for LLM', false), 2500);
          };
          show('Copying…', false);
          try {
            await copyWhenReady(fetchPacket(packet.url));
            show('Copied! Paste into any LLM', true);
          } catch {
            try {
              await navigator.clipboard.writeText(packet.prompt);
              show('Copied link prompt', true);
            } catch {
              show('Copy for LLM', false);
              window.prompt('Copy this prompt for your LLM:', packet.prompt);
            }
          }
        });
      }
      x.root.addEventListener('click', (e) => {
        if (e.target === x.root) close();
      });
      x.chapter.addEventListener('change', () => goTo(Number(x.chapter.value), 0, 0, true));
      x.section.addEventListener('change', () => goTo(r.ch, Number(x.section.value), 0, true));
      x.prev.addEventListener('click', () => step(-1));
      x.next.addEventListener('click', () => step(1));
      let t = null;
      x.search.addEventListener('input', () => {
        r.query = x.search.value;
        clearTimeout(t);
        t = setTimeout(runSearch, r.scope === 'all' ? 260 : 120);
      });
      x.scopeBtns.forEach((b) => b.addEventListener('click', () => setScope(b.dataset.srScope)));
      x.layoutBtns.forEach((b) => b.addEventListener('click', () => setLayout(b.dataset.srLayout)));
      x.modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.srMode)));
      x.compareBar.addEventListener('click', (e) => {
        if (e.target.closest('[data-cmp-swap]')) swapCompare();
      });
      x.compareBar.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-cmp-side]');
        if (sel) pickCompareSide(sel.dataset.cmpSide, sel.value);
      });
      x.body.addEventListener('click', (e) => {
        const all = e.target.closest('[data-sr-search-all]');
        if (all) {
          setScope('all');
          return;
        }
        const link = e.target.closest('[data-line-link]');
        if (link && !link.closest('[data-jump]')) {
          e.preventDefault();
          r.focusLine = Number(link.dataset.lineLink) || 0;
          x.body.querySelectorAll('.sr-focus').forEach((node) => node.classList.remove('sr-focus'));
          link.closest('.sr-line').classList.add('sr-focus');
          writeHash();
          try {
            navigator.clipboard.writeText(location.href);
            link.dataset.copied = '1';
            setTimeout(() => delete link.dataset.copied, 1200);
          } catch {
            // clipboard unavailable: the URL bar still has the link
          }
          return;
        }
        const jump = e.target.closest('[data-jump]');
        if (jump) {
          e.preventDefault();
          const [ci, si, ln] = jump.dataset.jump.split(':').map(Number);
          goTo(ci, si, ln);
        }
      });
      document.addEventListener('keydown', (e) => {
        if (!isOpen()) return;
        if (e.key === 'Escape') {
          if (document.activeElement === x.search && x.search.value) {
            x.search.value = '';
            r.query = '';
            runSearch();
          } else close();
          return;
        }
        const typing = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
        if (typing) return;
        if (e.key === 'ArrowLeft') step(-1);
        else if (e.key === 'ArrowRight') step(1);
        else if (e.key === '/') {
          e.preventDefault();
          x.search.focus();
        }
      });
    }

    async function refreshUpdated(path) {
      if (/\/scripts\/index\.json$/.test(path || '')) {
        try {
          const j = await fetchJson('scripts/index.json');
          setIndex((j && j.scripts) || []);
        if (r.entry) {
          const fresh = byId.get(r.entry.id);
          if (fresh) r.entry = fresh;
          if (r.cmpEntry) {
            const freshCmp = byId.get(r.cmpEntry.id);
            if (freshCmp) r.cmpEntry = freshCmp;
          }
          renderHeader();
        }
        } catch {
          // ignore transient errors; cached index remains active
        }
        return;
      }
      const m = (path || '').match(/\/scripts\/([^/]+)\/([^/]+\.json)(?:\.gz)?$/);
      if (!m) return;
      const [, id, file] = m;
      if (file === 'meta.json') {
        metaCache.delete(id);
        const matchA = r.entry && r.entry.id === id;
        const matchB = r.cmpEntry && r.cmpEntry.id === id;
        if (!matchA && !matchB) return;
        try {
          if (matchA) r.meta = await loadMeta(r.entry);
          if (matchB) {
            r.cmpMeta = await loadMeta(r.cmpEntry);
            r.cmpMap = buildCmpMap(r.cmpMeta);
          }
        } catch {
          return;
        }
        r.ch = Math.min(r.ch, r.meta.chapters.length - 1);
        r.sec = Math.min(r.sec, r.meta.chapters[r.ch].sections.length - 1);
        renderHeader();
        fillChapterSelect();
        fillSectionSelect();
        if (r.query && r.scope === 'all') await runCorpusSearch();
        else await renderSection(false);
        return;
      }
      const key = `${id}/${file}`;
      chapterCache.delete(key);
      const matchA = r.entry && r.entry.id === id && r.meta;
      const matchB = r.cmpEntry && r.cmpEntry.id === id && r.cmpMeta;
      if (!matchA && !matchB) return;
      if (r.query && r.scope === 'all') await runCorpusSearch();
      else {
        const hitB = matchB ? matchSectionB(r.ch, r.sec) : null;
        if ((matchA && secRef(r.ch, r.sec).file === key) || (hitB && secRefFor(r.cmpMeta, hitB.ci, hitB.si).file === key)) {
          await renderSection(false);
        }
      }
    }

    return { setIndex, open, openCompare, close, isOpen, wire, parseHash, refreshUpdated };
  })();

  function wireEvents() {
    el.container.addEventListener('error', coverFallback, true);
    const srCover = document.getElementById('sr-cover');
    if (srCover) srCover.addEventListener('error', coverFallback);
    let debounceTimer = null;
    el.q.addEventListener('input', () => {
      state.q = el.q.value;
      el.clearQ.classList.toggle('hidden', !state.q);
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => applyFilters(true), 120);
    });

    el.clearQ.addEventListener('click', () => {
      state.q = '';
      el.q.value = '';
      el.clearQ.classList.add('hidden');
      applyFilters(true);
      el.q.focus();
    });

    const bindSelect = (node, key, isNum = false) => {
      node.addEventListener('change', () => {
        state[key] = isNum ? Number(node.value) : node.value;
        applyFilters(true);
      });
    };

    bindSelect(el.lang, 'lang');
    msModel.onChange((v) => {
      state.model = v;
      applyFilters(true);
    });
    bindSelect(el.minYear, 'minYear', true);
    bindSelect(el.sort, 'sort');
    bindSelect(el.scope, 'scope');
    bindSelect(el.reltype, 'reltype');
    bindSelect(el.length, 'length');
    bindSelect(el.platform, 'platform');
    bindSelect(el.minRating, 'minRating', true);
    bindSelect(el.minVotes, 'minVotes', true);
    bindSelect(el.tagMode, 'tagMode');
    bindSelect(el.tagSpoil, 'tagSpoil', true);

    const bindToggle = (node, key) => {
      node.addEventListener('click', () => {
        state[key] = !state[key];
        node.setAttribute('aria-pressed', String(state[key]));
        applyFilters(true);
      });
    };
    bindToggle(el.released, 'releasedOnly');
    bindToggle(el.hasScript, 'hasScript');

    el.tagInherit.addEventListener('change', () => {
      state.tagInherit = el.tagInherit.checked;
      applyFilters(true);
      if (state.tbOpen) renderTagBrowser();
    });

    el.viewGrid.addEventListener('click', () => {
      state.view = 'grid';
      el.viewGrid.classList.add('active');
      el.viewTable.classList.remove('active');
      writeUrlState();
      renderResults();
    });

    el.viewTable.addEventListener('click', () => {
      state.view = 'table';
      el.viewTable.classList.add('active');
      el.viewGrid.classList.remove('active');
      writeUrlState();
      renderResults();
    });

    el.blurNsfw.addEventListener('change', () => {
      state.blurNsfw = el.blurNsfw.checked;
      saveBlurPref();
      renderResults();
    });

    if (el.themeToggle) {
      el.themeToggle.addEventListener('click', () => {
        const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem(THEME_PREF_KEY, next);
        } catch {
          // ignore storage errors
        }
      });
    }

    // Logo = home. Ctrl/middle-click opens a fresh tab (plain link); a normal click resets in place
    // and pushes a history entry so Back returns to the previous filters.
    const brandHome = document.getElementById('brand-home');
    const homeHref = () => (state.adminMode ? '?admin=1' : location.pathname);
    brandHome.addEventListener('pointerenter', () => brandHome.setAttribute('href', homeHref()));
    brandHome.addEventListener('focus', () => brandHome.setAttribute('href', homeHref()));
    brandHome.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        brandHome.setAttribute('href', homeHref());
        return;
      }
      event.preventDefault();
      if (state.tbOpen) closeTagBrowser();
      history.pushState(null, '', location.pathname + location.search);
      resetViewState();
      syncControlsFromState();
      applyFilters(true);
      window.scrollTo({ top: 0 });
    });
    window.addEventListener('popstate', () => {
      resetViewState();
      readUrlState();
      syncControlsFromState();
      applyFilters(false);
    });

    el.resetBtn.addEventListener('click', () => {
      state.q = '';
      state.model = 'any';
      state.minYear = 0;
      state.scope = 'all';
      state.reltype = 'any';
      state.releasedOnly = true;
      state.hasScript = false;
      state.length = 'any';
      state.platform = 'any';
      state.minRating = 0;
      state.minVotes = 0;
      state.includeTags = [];
      state.excludeTags = [];
      state.tagMode = 'and';
      state.tagSpoil = 0;
      state.tagInherit = true;
      syncControlsFromState();
      applyFilters(true);
    });

    el.adminExit.addEventListener('click', () => {
      state.adminMode = false;
      updateAdminBar();
      writeUrlState();
      renderResults();
    });

    el.adminClear.addEventListener('click', () => {
      if (!Object.keys(state.adminDrafts).length) return;
      if (!window.confirm('Clear all staged local model overrides?')) return;
      state.adminDrafts = {};
      saveAdminDrafts();
      applyFilters(false);
    });

    el.adminCopy.addEventListener('click', async () => {
      let base = {
        _comment:
          "Manual AI/MTL model overrides. Add release IDs under 'releases' or VN IDs under 'vns'. Committing changes to main automatically rebuilds and deploys the website.",
        releases: {},
        vns: {},
      };
      try {
        const r = await fetch(RAW_OVERRIDES_URL, { cache: 'no-store' });
        if (r.ok) {
          const parsed = await r.json();
          if (parsed && typeof parsed === 'object') {
            base = {
              _comment: parsed._comment || base._comment,
              releases: { ...(parsed.releases || {}) },
              vns: { ...(parsed.vns || {}) },
            };
          }
        }
      } catch {
        // fall back to fresh base object
      }

      for (const [rid, models] of Object.entries(state.adminDrafts)) {
        base.releases[rid] = models;
      }

      const jsonText = JSON.stringify(base, null, 2) + '\n';
      try {
        await navigator.clipboard.writeText(jsonText);
        const orig = el.adminCopy.textContent;
        el.adminCopy.textContent = 'Copied! Paste into GitHub ↗';
        setTimeout(() => {
          el.adminCopy.textContent = orig;
        }, 2500);
      } catch {
        window.prompt('Copy this JSON into overrides/models.json:', jsonText);
      }
    });

    setupRecent();
    setupTagAutocomplete();
    setupTagBrowser();
  }

  // ---- data loading ----------------------------------------------------------
  // index.html starts the downloads in <head> (window.__boot) so they overlap with app.js.
  const boot = window.__boot || {};

  function bootFetch(key, url) {
    const p = boot[key];
    boot[key] = null;
    return Promise.resolve(p)
      .catch(() => null)
      .then((resp) => (resp && resp.ok ? resp : fetch(url)));
  }

  // Reads a JSON response while reporting progress (expectedBytes = uncompressed size)
  async function readJsonWithProgress(resp, expectedBytes, onProgress) {
    if (!resp.body || !resp.body.getReader || !expectedBytes || typeof TextDecoder === 'undefined') {
      return resp.json();
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress(Math.min(99, Math.floor((received / expectedBytes) * 100)));
    }
    const buf = new Uint8Array(received);
    let off = 0;
    for (const c of chunks) {
      buf.set(c, off);
      off += c.length;
    }
    return JSON.parse(new TextDecoder().decode(buf));
  }

  function prepVn(vn) {
    const extra = [];
    for (const e of Object.values(vn.mtl || {})) {
      for (const r of e.r || []) {
        if (r[1]) extra.push(r[1]);
        if (Array.isArray(r[6])) extra.push(...r[6]);
      }
    }
    return {
      ...vn,
      _search: [vn.id, vn.t, vn.ot, vn.al, ...extra].filter(Boolean).join(' ').toLowerCase(),
    };
  }

  function showPreview(first) {
    state.preview = { lang: first.lang || 'en', total: first.total || first.vns.length, pct: 0 };
    buildTagTaxonomy(first.tags || {});
    state.recent = first.recent || {};
    state.vns = first.vns.map(prepVn);
    populateDropdowns(first);
    syncControlsFromState();
    applyFilters(false);
    el.dbStatus.textContent = 'Loading full catalog…';
  }

  function setPreviewProgress(pct) {
    if (!state.preview || pct === state.preview.pct) return;
    state.preview.pct = pct;
    el.dbStatus.textContent = `Loading full catalog… ${pct}%`;
    const wait = document.getElementById('preview-wait');
    if (wait) wait.textContent = previewWaitText();
  }

  function applyCatalog(catalog, tagsPayload) {
    state.catalog = catalog;
    state.preview = null;
    buildTagTaxonomy((tagsPayload && tagsPayload.tags) || catalog.tags || {});
    state.recent = catalog.recent || {};
    state.vns = (catalog.vns || []).map(prepVn);

    const platCounts = {};
    for (const vn of state.vns) {
      for (const pl of vn.pl || []) platCounts[pl] = (platCounts[pl] || 0) + 1;
    }
    const updatedDate = catalog.updatedAt ? new Date(catalog.updatedAt).toISOString().slice(0, 10) : 'unknown';
    el.dbStatus.textContent = `${state.vns.length.toLocaleString()} MTL VNs · ${catalog.dumpDate ? `VNDB data from ${catalog.dumpDate}` : `Updated ${updatedDate}`}`;
    el.dbStatus.title = `Site rebuilt ${updatedDate}${catalog.dumpDate ? `; built from the VNDB database dump of ${catalog.dumpDate}` : ''}`;

    populateDropdowns({ stats: catalog.stats, totalVns: state.vns.length, platCounts });
    syncControlsFromState();
    applyFilters(false);
    if (state.tbOpen) renderTagBrowser();
  }

  // Tag descriptions (tooltips, tag browser, tag search) load after everything else
  let tagDescsPromise = null;
  function loadTagDescs(force = false) {
    if (tagDescsPromise && !force) return tagDescsPromise;
    tagDescsPromise = fetch('data/tag-desc.json')
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((payload) => {
        if (!payload || !payload.descs) return;
        state.tagDescs = payload.descs;
        for (const [id, desc] of Object.entries(payload.descs)) {
          const meta = state.tagMeta.get(id);
          if (meta) {
            meta.desc = desc;
            meta.descLower = desc.toLowerCase();
          }
        }
        el.container.querySelectorAll('.vn-tag-btn[data-tag]').forEach((btn) => {
          const meta = state.tagMeta.get(btn.dataset.tag);
          if (meta) btn.title = tagTip(meta);
        });
        if (state.tbOpen) renderTagBrowser();
      })
      .catch(() => {
        tagDescsPromise = null;
      });
    return tagDescsPromise;
  }

  function whenIdle(fn) {
    if ('requestIdleCallback' in window) requestIdleCallback(fn, { timeout: 4000 });
    else setTimeout(fn, 1500);
  }

  // Re-read catalog + tags (used when the service worker reports a newer daily build)
  let reloadTimer = 0;
  function scheduleDataReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      try {
        const [catResp, tagsResp] = await Promise.all([fetch('data/catalog.json'), fetch('data/tags.json')]);
        if (!catResp.ok) return;
        const catalog = await catResp.json();
        const tagsPayload = tagsResp.ok ? await tagsResp.json() : null;
        if (state.catalog && catalog.updatedAt === state.catalog.updatedAt) return;
        applyCatalog(catalog, tagsPayload);
        loadTagDescs(true);
      } catch {
        // keep showing the data we have
      }
    }, 800);
  }

  const SW_CHECK_MIN_GAP_MS = 5 * 60 * 1000; // at most one update check per 5 minutes

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.type !== 'data-updated') return;
      if (/\/data\/(catalog|tags)\.json$/.test(msg.path || '')) scheduleDataReload();
      else if (/\/data\/tag-desc\.json$/.test(msg.path || '')) loadTagDescs(true);
      else if (/\/scripts\/.+\.json$/.test(msg.path || '')) ScriptReader.refreshUpdated(msg.path);
    });
    navigator.serviceWorker
      .register('sw.js')
      .then((reg) => {
        // Browsers only look for a new sw.js when a page is opened, so a tab left open would not
        // get a new deploy (or its one-time reload, see RELOAD_EPOCH in sw.js) until then. Also
        // check when the visitor comes back to the tab, and hourly while it stays in view.
        let lastCheck = Date.now();
        const check = () => {
          if (document.visibilityState !== 'visible' || Date.now() - lastCheck < SW_CHECK_MIN_GAP_MS) return;
          lastCheck = Date.now();
          reg.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', check);
        setInterval(check, 60 * 60 * 1000);
      })
      .catch(() => {});
  }

  async function init() {
    loadAdminDrafts();
    loadBlurPref();
    readUrlState();
    const initialScript = ScriptReader.parseHash();
    wireEvents();
    ScriptReader.wire();

    // Start everything at once (the <head> script usually already has)
    const scriptsP = bootFetch('scripts', 'scripts/index.json')
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((j) => ScriptReader.setIndex((j && j.scripts) || []))
      .catch(() => ScriptReader.setIndex([]));
    const wantPreview = Boolean(boot.first);
    const firstP = wantPreview
      ? bootFetch('first', 'data/first.json')
          .then((resp) => (resp.ok ? resp.json() : null))
          .catch(() => null)
      : Promise.resolve(null);
    let catalogP = null;
    let tagsP = null;
    const startFull = () => {
      if (catalogP) return;
      catalogP = bootFetch('catalog', 'data/catalog.json');
      tagsP = bootFetch('tags', 'data/tags.json')
        .then((resp) => (resp.ok ? resp.json() : null))
        .catch(() => null);
    };
    // With a snapshot coming, the catalog waits until the first page is shown (bandwidth goes
    // to what is visible first); otherwise it starts now.
    if (!wantPreview) startFull();

    try {
      // 1. First page from the small snapshot (default view only)
      let expectedBytes = 0;
      const first = await firstP;
      if (first && Array.isArray(first.vns) && previewCoversState(first)) {
        await scriptsP;
        showPreview(first);
        expectedBytes = first.catalogBytes || 0;
      }
      startFull();

      // 2. Full catalog (streamed, with progress when the size is known)
      const catResp = await catalogP;
      if (!catResp.ok) throw new Error(`HTTP ${catResp.status} loading data/catalog.json`);
      const catalog = await readJsonWithProgress(catResp, expectedBytes, setPreviewProgress);
      const tagsPayload = await tagsP;
      await scriptsP;
      applyCatalog(catalog, tagsPayload);

      if (initialScript && initialScript.id) {
        ScriptReader.open(initialScript.id, initialScript);
      }
      whenIdle(() => loadTagDescs());
      registerServiceWorker();
    } catch (err) {
      state.preview = null;
      el.dbStatus.textContent = 'Catalog unavailable';
      el.errorBanner.classList.remove('hidden');
      el.errorBanner.innerHTML = `
        <strong>Could not load <code>data/catalog.json</code>.</strong><br/>
        ${esc(err.message)}. If you are running locally, generate the catalog with
        <code>node scripts/build-site-data.mjs</code> and serve <code>site/</code> over HTTP
        (or trigger the GitHub Actions workflow to deploy automatically).
      `;
    }
  }

  // The snapshot only matches the default view on page 1
  function previewCoversState(first) {
    state.preview = { lang: first.lang || 'en', total: 0, pct: 0 };
    const ok = previewCovers() && state.page === 1;
    state.preview = null;
    return ok;
  }

  init();
})();
