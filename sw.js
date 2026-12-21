// Service worker : garde l'application sur le téléphone pour qu'elle s'ouvre sans réseau.
// Après une modification des fichiers, augmentez le numéro de version.
const VERSION = 'gestion-stock-v8';
const FICHIERS = ['./', './index.html', './app.js', './config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fichiers de l'application : réponse immédiate depuis le cache, mise à jour en arrière-plan.
// Les appels au serveur (Apps Script) ne passent pas par ici.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const enCache = await cache.match(req, { ignoreSearch: true });
      const reseau = fetch(req)
        .then((rep) => { if (rep && rep.ok) cache.put(req, rep.clone()); return rep; })
        .catch(() => null);
      if (enCache) { e.waitUntil(reseau); return enCache; }
      const rep = await reseau;
      return rep || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error());
    })
  );
});

// Toucher une notification ouvre (ou remet devant) l'application
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((liste) => {
    for (const c of liste) if ('focus' in c) return c.focus();
    return self.clients.openWindow ? self.clients.openWindow('./') : undefined;
  }));
});
