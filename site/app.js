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
  };

  const state = {
    catalog: null,
    vns: [],
    tags: {},
    tagList: [],
    filtered: [],
    page: 1,
    view: 'grid',
    blurNsfw: true,
    q: '',
    lang: 'en',
    scope: 'all',
    reltype: 'any',
    length: 'any',
    platform: 'any',
    minRating: 0,
    minVotes: 0,
    sort: 'mtl_date',
    includeTags: [],
    excludeTags: [],
  };

  const el = {
    dbStatus: document.getElementById('db-status'),
    blurNsfw: document.getElementById('opt-blur-nsfw'),
    q: document.getElementById('f-query'),
    clearQ: document.getElementById('btn-clear-q'),
    lang: document.getElementById('f-lang'),
    sort: document.getElementById('f-sort'),
    scope: document.getElementById('f-scope'),
    reltype: document.getElementById('f-reltype'),
    length: document.getElementById('f-length'),
    platform: document.getElementById('f-platform'),
    minRating: document.getElementById('f-minrating'),
    minVotes: document.getElementById('f-minvotes'),
    tagInput: document.getElementById('f-tag-input'),
    tagSuggestions: document.getElementById('tag-suggestions'),
    activeTags: document.getElementById('active-tags'),
    resetBtn: document.getElementById('btn-reset'),
    viewGrid: document.getElementById('btn-view-grid'),
    viewTable: document.getElementById('btn-view-table'),
    summaryTop: document.getElementById('results-summary'),
    summaryBottom: document.getElementById('results-summary-bottom'),
    pagTop: document.getElementById('pagination-top'),
    pagBottom: document.getElementById('pagination-bottom'),
    errorBanner: document.getElementById('error-banner'),
    container: document.getElementById('results-container'),
  };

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

  function coverUrl(imgId) {
    if (!imgId || !/^cv\d+$/.test(imgId)) return '';
    const num = Number(imgId.slice(2));
    const dir = String(num % 100).padStart(2, '0');
    return `https://t.vndb.org/cv/${dir}/${num}.jpg`;
  }

  function langName(code) {
    return LANG_NAMES[code] || code.toUpperCase();
  }

  function readUrlState() {
    const p = new URLSearchParams(location.search);
    if (p.has('q')) state.q = p.get('q') || '';
    if (p.has('lang')) state.lang = p.get('lang') || 'en';
    if (p.has('scope')) state.scope = p.get('scope') || 'all';
    if (p.has('rel')) state.reltype = p.get('rel') || 'any';
    if (p.has('len')) state.length = p.get('len') || 'any';
    if (p.has('plat')) state.platform = p.get('plat') || 'any';
    if (p.has('mr')) state.minRating = Number(p.get('mr')) || 0;
    if (p.has('mv')) state.minVotes = Number(p.get('mv')) || 0;
    if (p.has('sort')) state.sort = p.get('sort') || 'mtl_date';
    if (p.has('view')) state.view = p.get('view') === 'table' ? 'table' : 'grid';
    if (p.has('tags')) state.includeTags = p.get('tags').split(',').filter(Boolean);
    if (p.has('xtags')) state.excludeTags = p.get('xtags').split(',').filter(Boolean);
    if (p.has('p')) state.page = Math.max(1, Number(p.get('p')) || 1);
  }

  function writeUrlState() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.lang !== 'en') p.set('lang', state.lang);
    if (state.scope !== 'all') p.set('scope', state.scope);
    if (state.reltype !== 'any') p.set('rel', state.reltype);
    if (state.length !== 'any') p.set('len', state.length);
    if (state.platform !== 'any') p.set('plat', state.platform);
    if (state.minRating > 0) p.set('mr', String(state.minRating));
    if (state.minVotes > 0) p.set('mv', String(state.minVotes));
    if (state.sort !== 'mtl_date') p.set('sort', state.sort);
    if (state.view !== 'grid') p.set('view', state.view);
    if (state.includeTags.length) p.set('tags', state.includeTags.join(','));
    if (state.excludeTags.length) p.set('xtags', state.excludeTags.join(','));
    if (state.page > 1) p.set('p', String(state.page));

    const qs = p.toString();
    const nextUrl = qs ? `${location.pathname}?${qs}` : location.pathname;
    history.replaceState(null, '', nextUrl);
  }

  function syncControlsFromState() {
    el.q.value = state.q;
    el.clearQ.classList.toggle('hidden', !state.q);
    el.lang.value = state.lang;
    el.sort.value = state.sort;
    el.scope.value = state.scope;
    el.reltype.value = state.reltype;
    el.length.value = state.length;
    el.platform.value = state.platform;
    el.minRating.value = String(state.minRating);
    el.minVotes.value = String(state.minVotes);
    el.viewGrid.classList.toggle('active', state.view === 'grid');
    el.viewTable.classList.toggle('active', state.view === 'table');
    renderActiveTags();
  }

  function getMtlEntry(vn, lang) {
    if (lang === 'all') {
      // Merge across all languages on this VN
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
          merged.r.push([...rel, l]);
        }
      }
      if (merged) merged.r.sort((a, b) => b[5] - a[5]);
      return merged;
    }
    const e = vn.mtl && vn.mtl[lang];
    if (!e) return null;
    return {
      ...e,
      r: (e.r || []).map((rel) => [...rel, lang]),
    };
  }

  function matchesRelType(mtl, reltype) {
    if (reltype === 'any') return true;
    if (reltype === 'complete') return Boolean(mtl.c);
    if (reltype === 'patch') return Boolean(mtl.p);
    if (reltype === 'full') return Boolean(mtl.f);
    if (reltype === 'unofficial') return Boolean(mtl.u);
    if (reltype === 'official') return Boolean(mtl.o);
    return true;
  }

  function applyFilters(resetPage = true) {
    if (resetPage) state.page = 1;
    const tokens = state.q
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const out = [];
    for (const vn of state.vns) {
      const mtl = getMtlEntry(vn, state.lang);
      if (!mtl) continue;
      if (!matchesRelType(mtl, state.reltype)) continue;

      if (state.scope === 'mtl-only' && state.lang !== 'all') {
        if (vn.hl && vn.hl.includes(state.lang)) continue;
      } else if (state.scope === 'has-human' && state.lang !== 'all') {
        if (!vn.hl || !vn.hl.includes(state.lang)) continue;
      }

      if (state.length !== 'any' && String(vn.len) !== state.length) continue;
      if (state.platform !== 'any' && (!vn.pl || !vn.pl.includes(state.platform))) continue;
      if (state.minRating > 0 && (vn.r || 0) < state.minRating) continue;
      if (state.minVotes > 0 && (vn.vc || 0) < state.minVotes) continue;

      if (state.includeTags.length) {
        let ok = true;
        for (const tid of state.includeTags) {
          if (!vn.tg || !vn.tg.includes(tid)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      if (state.excludeTags.length) {
        let bad = false;
        for (const tid of state.excludeTags) {
          if (vn.tg && vn.tg.includes(tid)) {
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

      out.push({ vn, mtl });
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

    const hasActiveFilter =
      Boolean(state.q) ||
      state.scope !== 'all' ||
      state.reltype !== 'any' ||
      state.length !== 'any' ||
      state.platform !== 'any' ||
      state.minRating > 0 ||
      state.minVotes > 0 ||
      state.includeTags.length > 0 ||
      state.excludeTags.length > 0;
    el.resetBtn.classList.toggle('hidden', !hasActiveFilter);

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

  function renderResults() {
    const total = state.filtered.length;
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
        const imgSrc = coverUrl(vn.img);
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

        const tagsHtml = (vn.tg || [])
          .slice(0, 7)
          .map((tid) => {
            const info = state.tags[tid];
            if (!info) return '';
            return `<button type="button" class="vn-tag-btn" data-tag="${esc(tid)}" title="Filter by tag: ${esc(info[0])}">${esc(info[0])}</button>`;
          })
          .join('');

        const releasesHtml = (mtl.r || [])
          .slice(0, 3)
          .map(([rid, rtitle, isPatch, isOfficial, isComplete, rdate, rlang]) => {
            const flags = [
              state.lang === 'all' ? rlang.toUpperCase() : '',
              isPatch ? 'Patch' : 'Full',
              isOfficial ? 'Official' : '',
              isComplete ? '' : 'Partial',
            ]
              .filter(Boolean)
              .join(' · ');
            return `
              <div class="rel-item">
                <a class="rel-link" href="https://vndb.org/${esc(rid)}" target="_blank" rel="noopener" title="${esc(rtitle)}">
                  ${esc(rid)}: ${esc(rtitle)}
                </a>
                <span class="rel-meta">
                  <span>${esc(flags)}</span>
                  <span>${formatIntDate(rdate)}</span>
                </span>
              </div>
            `;
          })
          .join('');

        const moreCount = Math.max(0, (mtl.r || []).length - 3);
        const moreHtml = moreCount
          ? `<div class="rel-item" style="color:var(--muted);font-size:11px">+ ${moreCount} more MTL release${moreCount > 1 ? 's' : ''} on VNDB</div>`
          : '';

        return `
          <article class="vn-card">
            <div class="vn-card-top">
              <div class="vn-cover-wrap ${shouldBlur ? 'blurred' : ''}" data-blur="${shouldBlur ? '1' : '0'}">
                ${
                  imgSrc
                    ? `<img class="vn-cover" src="${esc(imgSrc)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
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
      btn.addEventListener('click', () => {
        const tid = btn.dataset.tag;
        if (tid && !state.includeTags.includes(tid)) {
          state.includeTags.push(tid);
          state.excludeTags = state.excludeTags.filter((x) => x !== tid);
          renderActiveTags();
          applyFilters(true);
        }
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
            ([rid, rtitle, isPatch, isOfficial]) =>
              `<a href="https://vndb.org/${esc(rid)}" target="_blank" rel="noopener" title="${esc(rtitle)}">${esc(rid)}${isPatch ? ' (P)' : ''}${isOfficial ? ' (Off)' : ''}</a>`
          )
          .join(', ');

        return `
          <tr>
            <td>
              <a href="https://vndb.org/${esc(vn.id)}" target="_blank" rel="noopener" style="font-weight:600">${esc(vn.t)}</a>
              ${vn.ot ? `<div style="font-size:11px;color:var(--muted)">${esc(vn.ot)}</div>` : ''}
            </td>
            <td>${vn.r > 0 ? `<strong>${(vn.r / 100).toFixed(2)}</strong> <span style="color:var(--muted)">(${vn.vc})</span>` : '—'}</td>
            <td>${vn.len && LENGTH_LABELS[vn.len] ? LENGTH_LABELS[vn.len].split(' ')[0] : '—'}</td>
            <td>${formatIntDate(vn.rel)}</td>
            <td>${formatIntDate(mtl.d)}</td>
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
            <th>Status</th>
            <th>MTL Releases</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function renderActiveTags() {
    const chips = [
      ...state.includeTags.map((tid) => ({ tid, type: 'include' })),
      ...state.excludeTags.map((tid) => ({ tid, type: 'exclude' })),
    ];
    el.activeTags.innerHTML = chips
      .map(({ tid, type }) => {
        const name = (state.tags[tid] && state.tags[tid][0]) || tid;
        const prefix = type === 'include' ? '+' : '−';
        return `<span class="tag-chip ${type}" data-tid="${esc(tid)}" data-type="${type}" title="Click to remove">${prefix} ${esc(name)} &times;</span>`;
      })
      .join('');

    el.activeTags.querySelectorAll('.tag-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const tid = chip.dataset.tid;
        state.includeTags = state.includeTags.filter((x) => x !== tid);
        state.excludeTags = state.excludeTags.filter((x) => x !== tid);
        renderActiveTags();
        applyFilters(true);
      });
    });
  }

  function setupTagAutocomplete() {
    el.tagInput.addEventListener('input', () => {
      const raw = el.tagInput.value.trim();
      if (!raw) {
        el.tagSuggestions.classList.add('hidden');
        return;
      }
      const isExclude = raw.startsWith('-');
      const query = (isExclude ? raw.slice(1) : raw).trim().toLowerCase();
      if (!query) {
        el.tagSuggestions.classList.add('hidden');
        return;
      }

      const matches = state.tagList
        .filter((t) => t.lower.includes(query))
        .slice(0, 15);

      if (!matches.length) {
        el.tagSuggestions.classList.add('hidden');
        return;
      }

      el.tagSuggestions.innerHTML = matches
        .map(
          (t) => `
          <div class="tag-suggestion-item" data-tid="${esc(t.id)}" data-exclude="${isExclude ? '1' : '0'}">
            <span>${isExclude ? '− ' : '+ '}${esc(t.name)}</span>
            <span class="tag-suggestion-cat">${esc(t.cat)}</span>
          </div>
        `
        )
        .join('');
      el.tagSuggestions.classList.remove('hidden');

      el.tagSuggestions.querySelectorAll('.tag-suggestion-item').forEach((item) => {
        item.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const tid = item.dataset.tid;
          const exc = item.dataset.exclude === '1';
          if (exc) {
            if (!state.excludeTags.includes(tid)) state.excludeTags.push(tid);
            state.includeTags = state.includeTags.filter((x) => x !== tid);
          } else {
            if (!state.includeTags.includes(tid)) state.includeTags.push(tid);
            state.excludeTags = state.excludeTags.filter((x) => x !== tid);
          }
          el.tagInput.value = '';
          el.tagSuggestions.classList.add('hidden');
          renderActiveTags();
          applyFilters(true);
        });
      });
    });

    el.tagInput.addEventListener('blur', () => {
      setTimeout(() => el.tagSuggestions.classList.add('hidden'), 150);
    });
  }

  function populateDropdowns(catalog) {
    const byLang = (catalog.stats && catalog.stats.byLang) || {};
    const sortedLangs = Object.entries(byLang).sort((a, b) => b[1] - a[1]);

    const langOpts = [
      ...sortedLangs.map(([code, cnt]) => `<option value="${esc(code)}">${esc(langName(code))} (${cnt.toLocaleString()})</option>`),
      `<option value="all">All Languages (${catalog.vns.length.toLocaleString()})</option>`,
    ];
    el.lang.innerHTML = langOpts.join('');
    if (state.lang !== 'all' && !byLang[state.lang]) {
      state.lang = byLang.en ? 'en' : sortedLangs[0] ? sortedLangs[0][0] : 'all';
    }

    const platCounts = {};
    for (const vn of catalog.vns) {
      for (const pl of vn.pl || []) {
        platCounts[pl] = (platCounts[pl] || 0) + 1;
      }
    }
    const sortedPlats = Object.entries(platCounts).sort((a, b) => b[1] - a[1]);
    el.platform.innerHTML = [
      '<option value="any">Any platform</option>',
      ...sortedPlats.map(
        ([pl, cnt]) => `<option value="${esc(pl)}">${esc(PLAT_LABELS[pl] || pl.toUpperCase())} (${cnt.toLocaleString()})</option>`
      ),
    ].join('');
  }

  function wireEvents() {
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
    bindSelect(el.sort, 'sort');
    bindSelect(el.scope, 'scope');
    bindSelect(el.reltype, 'reltype');
    bindSelect(el.length, 'length');
    bindSelect(el.platform, 'platform');
    bindSelect(el.minRating, 'minRating', true);
    bindSelect(el.minVotes, 'minVotes', true);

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
      renderResults();
    });

    el.resetBtn.addEventListener('click', () => {
      state.q = '';
      state.scope = 'all';
      state.reltype = 'any';
      state.length = 'any';
      state.platform = 'any';
      state.minRating = 0;
      state.minVotes = 0;
      state.includeTags = [];
      state.excludeTags = [];
      syncControlsFromState();
      applyFilters(true);
    });

    setupTagAutocomplete();
  }

  async function init() {
    readUrlState();
    wireEvents();

    try {
      const resp = await fetch('data/catalog.json');
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading data/catalog.json`);
      const catalog = await resp.json();

      state.catalog = catalog;
      state.tags = catalog.tags || {};
      state.tagList = Object.entries(state.tags)
        .map(([id, [name, cat]]) => ({ id, name, cat, lower: name.toLowerCase() }))
        .sort((a, b) => a.name.localeCompare(b.name));

      // Pre-build lowercase search string per VN for instant filtering
      state.vns = (catalog.vns || []).map((vn) => {
        const relTitles = [];
        for (const e of Object.values(vn.mtl || {})) {
          for (const r of e.r || []) {
            if (r[1]) relTitles.push(r[1]);
          }
        }
        return {
          ...vn,
          _search: [vn.id, vn.t, vn.ot, vn.al, ...relTitles].filter(Boolean).join(' ').toLowerCase(),
        };
      });

      const updatedDate = catalog.updatedAt ? new Date(catalog.updatedAt).toISOString().slice(0, 10) : 'unknown';
      el.dbStatus.textContent = `${state.vns.length.toLocaleString()} MTL VNs · Updated ${updatedDate}`;

      populateDropdowns(catalog);
      syncControlsFromState();
      applyFilters(false);
    } catch (err) {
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

  init();
})();
