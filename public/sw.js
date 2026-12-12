/* Remindi service worker: offline fallback, static caching, Web Push. */

const VERSION = 'remindi-v3'
const STATIC_CACHE = `${VERSION}-static`
const OFFLINE_URL = '/offline.html'
const PRECACHE = [
  OFFLINE_URL,
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/badge-96.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

// Only two kinds of request are handled here; everything else (API routes,
// Supabase, third-party scripts) goes straight to the network untouched, so
// the app never sees stale data.
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Page loads: always the network; the offline page only when it fails.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)))
    return
  }

  // Next.js build assets have content hashes in their names, so they never change.
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(STATIC_CACHE).then((c) => c.put(req, copy))
            }
            return res
          })
      )
    )
  }
})

// ── Push ─────────────────────────────────────────────────────────────────────

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (_) {
    data = { body: event.data ? event.data.text() : '' }
  }

  const title = data.title || 'Remindi'
  const options = {
    body: data.body || 'You have a new notification',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    vibrate: [200, 100, 200],
    timestamp: data.ts || Date.now(),
    data: {
      url: data.url || '/',
      id: data.id || null,
      readToken: data.readToken || null,
    },
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}

  // Only ever navigate within Remindi.
  let target
  try {
    target = new URL(data.url || '/', self.location.origin)
    if (target.origin !== self.location.origin) target = new URL('/', self.location.origin)
  } catch (_) {
    target = new URL('/', self.location.origin)
  }

  const markRead =
    data.id && data.readToken
      ? fetch('/api/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: data.id, token: data.readToken }),
        }).catch(() => {})
      : Promise.resolve()

  const open = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
    if (win) {
      return win.focus().then((w) => (w && 'navigate' in w ? w.navigate(target.href) : w))
    }
    return self.clients.openWindow(target.href)
  })

  event.waitUntil(Promise.all([markRead, open]))
})

// The browser rotated the subscription (expiry, key change): re-subscribe and
// tell the server, which matches the old endpoint to the user.
self.addEventListener('pushsubscriptionchange', (event) => {
  const oldSub = event.oldSubscription
  const options = oldSub ? oldSub.options : null
  event.waitUntil(
    (options
      ? self.registration.pushManager.subscribe(options)
      : Promise.resolve(event.newSubscription)
    ).then((newSub) => {
      if (!newSub || !oldSub) return
      return fetch('/api/push/resubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldEndpoint: oldSub.endpoint, subscription: newSub.toJSON() }),
      })
    }).catch(() => {})
  )
})
