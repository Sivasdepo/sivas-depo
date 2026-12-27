const CACHE = "sivas-depo-v11";
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png"];
const LIBS = [
  "https://cdn.tailwindcss.com/3.4.17",
  "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",
  "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js"
];
const LIB_HOSTS = ["cdn.tailwindcss.com", "cdn.jsdelivr.net", "cdn.sheetjs.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" })));
    await Promise.all(LIBS.map(async (url) => {
      try { await cache.put(url, await fetch(url, { mode: "no-cors" })); } catch {}
    }));
    // Yeni sürüm (bildirim alıcısı) eski pencerelerin kapanmasını beklemesin
    await self.skipWaiting();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("sivas-depo-") && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function fetchAndStore(request) {
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Uygulama dosyaları: önce internet (güncellemeler hemen gelsin), olmazsa önbellek
  if (url.origin === self.location.origin) {
    const network = fetchAndStore(request);
    event.waitUntil(network.catch(() => {}));
    event.respondWith((async () => {
      const cached = (await caches.match(request, { ignoreSearch: true })) ||
        (request.mode === "navigate" ? await caches.match("./index.html") : undefined);
      if (!cached) return network;
      const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), 4000));
      return Promise.race([network.then((r) => (r.ok ? r : cached), () => cached), timeout]);
    })());
    return;
  }

  // Kütüphaneler ve yazı tipi: önce önbellek, arkada yenile
  if (LIB_HOSTS.includes(url.hostname)) {
    const network = fetchAndStore(request);
    event.waitUntil(network.catch(() => {}));
    event.respondWith(caches.match(request).then((cached) => cached || network));
  }
  // Supabase istekleri önbelleğe alınmaz
});

// Bildirimler
self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch {}
  event.waitUntil((async () => {
    await self.registration.showNotification(m.title || "Sivas Depo", {
      body: m.body || "",
      tag: m.tag || undefined,
      renotify: Boolean(m.tag),
      icon: "./icon-192.png",
      data: { hedef: m.tag || "" },
    });
    // Açık uygulamada zildeki sayı hemen güncellensin
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ tip: "zil-yenile" }));
  })());
});

self.addEventListener("notificationclick", (event) => {
  const hedef = event.notification.data?.hedef || event.notification.tag || "";
  event.notification.close();
  event.waitUntil((async () => {
    // Uygulama açılınca bildirimin söylediği yere gitsin (iPhone açılış adresini yok sayabiliyor)
    try {
      const c = await caches.open("depo-hedef");
      await c.put("./hedef", new Response(JSON.stringify({ hedef, zaman: Date.now() })));
    } catch {}
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (open) {
      open.postMessage({ tip: "bildirim-hedef" });
      return open.focus();
    }
    return self.clients.openWindow("./");
  })());
});
