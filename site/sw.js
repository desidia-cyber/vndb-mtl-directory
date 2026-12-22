/*
 * Service worker: makes repeat visits load instantly (and work offline) on slow connections.
 *
 * - App shell (page, script, styles, icons): served from cache, refreshed in the background.
 * - Data (data/*.json, scripts/*.json): served from cache, revalidated in the background
 *   (a cheap 304 when unchanged). When the daily build changes catalog.json, open pages are
 *   told so they can swap in the new data without a reload.
 *
 * VERSION and PRECACHE are rewritten by scripts/optimize-site.mjs at deploy time.
 *
 * RELOAD_EPOCH: bump it by hand when a change makes pages opened from the previous version
 * break (renamed files, changed data formats, ...). When the new worker takes over, every open
 * tab that was running an older epoch is reloaded once, so nobody has to hard-refresh.
 * This works even for tabs running old page code, because the worker does the reload itself.
 */
const VERSION = 'dev';
const RELOAD_EPOCH = 1;
const PRECACHE = ['./', 'app.js', 'style.css', 'avatar-84.webp', 'favicon-48.png'];

const SHELL = `shell-${VERSION}`;
const DATA = 'data-v1';
const META = 'meta';
const EPOCH_KEY = 'reload-epoch';
const DATA_WARM = ['data/first.json', 'data/catalog.json', 'data/tags.json', 'data/tag-desc.json', 'scripts/index.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      // Bypass the HTTP cache so the page itself ('./', unversioned) is the new deploy's copy
      await shell.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })));
      // Warm the data cache; these normally come straight from the HTTP cache the page just filled
      const data = await caches.open(DATA);
      await Promise.all(
        DATA_WARM.map(async (path) => {
          if (await data.match(path)) return;
          try {
            const resp = await fetch(path);
            if (resp.ok) await data.put(path, resp);
          } catch {
            // offline or missing: cached on first use instead
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  const activated = (async () => {
    // Keep the current shell and the one before it (a page loaded from the old shell may
    // still request its versioned assets), drop anything older.
    const shells = (await caches.keys()).filter((k) => k.startsWith('shell-') && k !== SHELL);
    await Promise.all(shells.slice(0, -1).map((k) => caches.delete(k)));
    await self.clients.claim();
    return epochWentUp(shells.length > 0);
  })();
  event.waitUntil(activated);
  // Reload only once activation has finished: until then the browser holds back this worker's
  // fetch events, so a reload started (and awaited) inside activation would wait forever.
  activated.then((reload) => reload && reloadOpenTabs()).catch(() => {});
});

// True once per RELOAD_EPOCH bump. A visitor with no stored epoch but an older shell cache ran
// a version from before the epoch existed (epoch 0); first-time visitors have neither.
async function epochWentUp(hadOlderShell) {
  const meta = await caches.open(META);
  const stored = await meta.match(EPOCH_KEY);
  const previous = stored ? Number(await stored.text()) || 0 : hadOlderShell ? 0 : RELOAD_EPOCH;
  await meta.put(EPOCH_KEY, new Response(String(RELOAD_EPOCH)));
  return previous < RELOAD_EPOCH;
}

async function reloadOpenTabs() {
  const clients = await self.clients.matchAll({ type: 'window' });
  for (const c of clients) c.navigate(c.url).catch(() => {});
}

function changed(oldResp, newResp) {
  const a = oldResp.headers;
  const b = newResp.headers;
  if (a.get('etag') && b.get('etag')) return a.get('etag') !== b.get('etag');
  if (a.get('last-modified') && b.get('last-modified')) return a.get('last-modified') !== b.get('last-modified');
  return a.get('content-length') !== b.get('content-length');
}

async function notify(path) {
  const clients = await self.clients.matchAll({ type: 'window' });
  for (const c of clients) c.postMessage({ type: 'data-updated', path });
}

// Stale-while-revalidate: answer from cache immediately, refresh the cache in the background
async function staleWhileRevalidate(event, cacheName, key, announce) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(key);
  const netReq = cached && cacheName === DATA ? new Request(event.request.url, { cache: 'no-cache' }) : event.request;
  const network = fetch(netReq).then(async (resp) => {
    if (resp && resp.ok && resp.type === 'basic' && !resp.redirected) {
      const isNew = cached && changed(cached, resp);
      await cache.put(key, resp.clone());
      if (announce && isNew) await notify(new URL(event.request.url).pathname);
    }
    return resp;
  });
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  return network;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // covers etc. use the normal HTTP cache
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel === 'sw.js' || rel.endsWith('.txt')) return; // eval packets: always the current one

  if (req.mode === 'navigate') {
    if (rel !== '' && rel !== 'index.html') return;
    // One cached copy of the page; filters live in the query string / hash
    event.respondWith(staleWhileRevalidate(event, SHELL, scope.href, false));
    return;
  }
  if (rel.startsWith('data/') || rel.startsWith('scripts/')) {
    // Same file regardless of cache-busting query strings
    const key = new Request(url.origin + url.pathname);
    event.respondWith(staleWhileRevalidate(event, DATA, key, true));
    return;
  }
  event.respondWith(staleWhileRevalidate(event, SHELL, req, false));
});
