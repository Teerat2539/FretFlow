/* FretFlow offline cache — bump VERSION on every deploy so phones pick up the new files. */
const VERSION = 'fretflow-v11';
const FILES = [
    "./",
    "index.html",
    "manifest.webmanifest",
    "css/app.css",
    "fonts/jetbrains-mono-500-latin.woff2",
    "fonts/jetbrains-mono-700-latin.woff2",
    "fonts/material-symbols.woff2",
    "fonts/sarabun-400-latin.woff2",
    "fonts/sarabun-400-thai.woff2",
    "fonts/sarabun-600-latin.woff2",
    "fonts/sarabun-600-thai.woff2",
    "fonts/sarabun-700-latin.woff2",
    "fonts/sarabun-700-thai.woff2",
    "icons/icon-180.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
    "icons/icon.svg",
    "js/ai-tab.js",
    "js/app.js",
    "js/gp-import.js",
    "js/tab-core.js",
    "js/tab-editor.js",
    "js/tab-view.js",
];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// cache-first; anything fetched later (e.g. vendor/alphaTab.min.js) is cached on first use
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put(e.request, cp)); }
    return r;
  })));
});
