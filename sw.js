// Офлайн работа: файловете на приложението се пазят в кеша.
// При промяна на файловете вдигни версията, за да се обнови кешът.
const CACHE = "slimplan-v12";
const FILES = ["./", "index.html", "style.css", "app.js", "data.js", "recipes.js", "meals2.js", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/icon-maskable-192.png", "icons/icon-maskable-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Първо от мрежата (за да идват новите версии), а без интернет – от кеша.
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // Снимките от Wikipedia: първо от кеша, за да се виждат и без интернет.
  if (url.hostname === "upload.wikimedia.org") {
    e.respondWith(caches.open("slimplan-img").then(c => c.match(e.request).then(hit => hit ||
      fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; }))));
    return;
  }
  if (url.origin !== location.origin) return;
  // cache: "no-cache" кара браузъра винаги да пита сървъра за нова версия на файловете.
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
