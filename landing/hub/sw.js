/* Service worker del Hub (PWA sin conexion). Lo genera vite.config.ts (plugin hubServiceWorker)
 * a partir de esta plantilla: __VERSION__ y __PRECACHE__ se reemplazan en cada build.
 *
 * Reglas:
 * - Solo GET del mismo origen y dentro del alcance del Hub. Nunca se toca la nube (Supabase, Worker
 *   de stems, Music AI): son otros origenes y pasan directo a la red.
 * - Navegaciones: red primero (la version publicada manda); sin red, el index.html guardado.
 * - Archivos del build (nombres con hash, inmutables): cache primero, guardados al instalar, asi el
 *   Hub completo, Estudio incluido, abre sin conexion aunque nunca se haya visitado esa vista.
 * - Una version nueva se instala en segundo plano y toma el control al cerrar las pestanas del Hub
 *   (sin skipWaiting): una pestana abierta nunca pierde los trozos de su version a mitad de uso.
 */
const VERSION = "3d32094ce42d"
const PRECACHE = ["apple-touch-icon.png","assets/RecordHubView-qRMxOR7U.js","assets/StudioHubView-BDk0RTpD.css","assets/StudioHubView-CAWkWPr2.js","assets/browser-Di4HagdL.js","assets/dist-6Yf98BzP.js","assets/dspAnalysis.worker-B__tR_Os.js","assets/esm-BZvL8UIV.js","assets/group1-shard1of1-3NSb0UoC.js","assets/group1-shard1of1-CnbItfYs.bin","assets/index-B58MmF8c.css","assets/index-Crt24qaA.js","assets/limiter.worklet-D_RF6SPC.js","assets/limiterModule-DqXCLj9y.js","assets/model-1Le92sfx.json","assets/model-BX-yrPKn.js","assets/opfsWriter.worker-DbmadeWX.js","assets/pitchShifter.worklet-CMy0KPl5.js","assets/pitchShifterModule-SYaiwA2y.js","assets/recorder.worklet-Da3gC8Ga.js","favicon.svg","icon-192.png","icon-512.png","icon-maskable-192.png","icon-maskable-512.png","icons.svg","manifest.webmanifest"]
const CACHE = `bandait-hub-${VERSION}`
const SCOPE = new URL(self.registration.scope)
// La raiz del alcance, no index.html: Cloudflare Pages redirige /hub/index.html a /hub/, y una
// respuesta redirigida no sirve para contestar una navegacion.
const INDEX = SCOPE.href
const PRECACHE_URLS = new Set(PRECACHE.map((path) => new URL(path, SCOPE).href))

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // index.html va siempre fresco (cache: 'reload' salta la cache HTTP del navegador).
      await cache.put(INDEX, await fetch(INDEX, { cache: 'reload' }))
      await cache.addAll([...PRECACHE_URLS].filter((url) => url !== INDEX))
    })
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('bandait-hub-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return
  // Rangos (audio parcial) y peticiones con credenciales raras: directo a la red.
  if (request.headers.has('range')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            void caches.open(CACHE).then((cache) => cache.put(INDEX, copy))
          }
          return response
        })
        .catch(async () => (await caches.match(INDEX, { cacheName: CACHE })) ?? Response.error())
    )
    return
  }

  const key = url.origin + url.pathname
  if (PRECACHE_URLS.has(key)) {
    event.respondWith(caches.match(key, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)))
  }
  // Lo demas (consultas con parametros, archivos que no son del build) va a la red sin guardarse.
})
