/* SplitExPro service worker – makes the site installable and opens fast.
   Network-first: you always get the newest version when online. */
const CACHE = "splitex-v6";
const SHELL = ["./", "index.html", "admin.html", "css/app.css", "js/config.js", "js/common.js", "js/store.js",
  "js/forms.js", "js/views.js", "js/landing.js", "js/admin.js", "js/vendor/supabase.js", "js/vendor/chart.umd.min.js",
  "js/vendor/xlsx.full.min.js", "js/vendor/jspdf.umd.min.js", "js/vendor/jspdf.plugin.autotable.min.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  "icons/icon-maskable-512.png", "icons/logo.png", "icons/favicon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // only handle GETs for this site + the CDN libraries; never touch Supabase API calls
  if (e.request.method !== "GET") return;
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
