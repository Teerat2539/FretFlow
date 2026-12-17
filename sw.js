/* FretFlow offline cache — bump VERSION on every deploy so phones pick up the new files. */
const VERSION = 'fretflow-v26';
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
    "js/tab-play.js",
    "js/tab-view.js",
];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('message', e => { if (e.data === 'version' && e.source) e.source.postMessage({ version: VERSION }); });
const SOUNDS = 'fretflow-sounds';   // guitar samples: big and never change, so they survive version bumps
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== SOUNDS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// cache-first; anything fetched later (e.g. vendor/alphaTab.min.js) is cached on first use
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(/\/vendor\/sounds\//.test(e.request.url) ? SOUNDS : VERSION).then(c => c.put(e.request, cp)); }
    return r;
  })));
});
