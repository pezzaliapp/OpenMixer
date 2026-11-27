// Service worker: rende OpenMixer utilizzabile anche offline.
const CACHE = 'openmixer-v10';
const FILES = [
  './', 'index.html', 'guida.html', 'demo/index.json', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg',
  'js/app.js', 'js/engine.js', 'js/mixer.js', 'js/controls.js', 'js/midi.js', 'js/recorder-worklet.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
// Prima la rete (così gli aggiornamenti arrivano subito), poi la cache se sei offline
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // «no-cache»: il browser chiede sempre al server se il file è cambiato (risposta 304 leggera),
  // così dopo un aggiornamento non si mescolano file vecchi e nuovi.
  const sameOrigin = new URL(e.request.url).origin === location.origin;
  e.respondWith(
    fetch(sameOrigin ? new Request(e.request, { cache: 'no-cache' }) : e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
