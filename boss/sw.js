/* Service worker do Zap/Boss: guarda só a casca das abas (a página abre sem
   internet). Cada quadro (AA220/AA410/AA170/AA160) segue com o service
   worker e o cache da própria área, sem mudar nada. */
'use strict';

const VERSAO = '1.0.0';   // só desta casca; suba ao mudar boss.js, app.css ou index.html
const CACHE_APP = 'z220-boss-v' + VERSAO;
const ARQUIVOS = ['.', 'index.html', 'boss.js', 'app.css', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE_APP)
    .then(c => c.addAll(ARQUIVOS.map(a => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys()
    .then(nomes => Promise.all(nomes.filter(n => n.startsWith('z220-boss-v') && n !== CACHE_APP).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(lista => {
    const aberta = lista.find(c => c.url.startsWith(self.registration.scope));
    return aberta ? aberta.focus() : self.clients.openWindow('.');
  }));
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    ev.respondWith(fetch(req)
      .then(resp => { const copia = resp.clone(); caches.open(CACHE_APP).then(c => c.put(req, copia)); return resp; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(g => g || caches.match('index.html'))));
    return;
  }
  ev.respondWith(caches.match(req).then(guardado => {
    const rede = fetch(req).then(resp => {
      if (resp && resp.ok) { const copia = resp.clone(); caches.open(CACHE_APP).then(c => c.put(req, copia)); }
      return resp;
    }).catch(() => guardado);
    return guardado || rede;
  }));
});
