// Server-only push code. Never import this from a client component: it reads
// the service-role key and the VAPID private key.

import { createECDH, createHmac, timingSafeEqual } from 'crypto'
import webpush from 'web-push'
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'

// ── Clients and config ──────────────────────────────────────────────────────

let adminClient: SupabaseClient | null = null
export function supabaseAdmin(): SupabaseClient {
  if (!adminClient) {
    adminClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return adminClient
}

// Env values pasted into dashboards often carry quotes, spaces or a newline.
function cleanEnv(value: string | undefined): string {
  return (value || '').trim().replace(/^["']|["']$/g, '').trim()
}
const vapidPublicKey = () => cleanEnv(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
const vapidPrivateKey = () => cleanEnv(process.env.VAPID_PRIVATE_KEY)

function vapidSubject(): string {
  const raw = cleanEnv(process.env.VAPID_EMAIL)
  const fallback = 'https://www.remindi.online'
  if (!raw) return fallback
  if (/^https:\/\/\S+$/.test(raw)) return raw
  const email = raw.replace(/^mailto:/i, '').trim()
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? `mailto:${email}` : fallback
}

let vapidCheck: string | null | undefined
/** Checks both VAPID keys decode and belong together. Never returns key material. */
function vapidKeyError(): string | null {
  if (vapidCheck !== undefined) return vapidCheck
  vapidCheck = (() => {
    try {
      const pub = Buffer.from(vapidPublicKey(), 'base64url')
      const priv = Buffer.from(vapidPrivateKey(), 'base64url')
      if (pub.length !== 65 || pub[0] !== 4) return 'NEXT_PUBLIC_VAPID_PUBLIC_KEY is not a valid VAPID public key'
      if (priv.length !== 32) return 'VAPID_PRIVATE_KEY is not a valid VAPID private key'
      const ecdh = createECDH('prime256v1')
      ecdh.setPrivateKey(priv)
      if (!ecdh.getPublicKey().equals(pub)) {
        return 'VAPID keys do not match: VAPID_PRIVATE_KEY is not the private half of NEXT_PUBLIC_VAPID_PUBLIC_KEY'
      }
      return null
    } catch {
      return 'VAPID keys could not be read'
    }
  })()
  return vapidCheck
}

let vapidReady = false
export function pushConfigError(): string | null {
  if (!vapidPublicKey() || !vapidPrivateKey()) {
    return 'Push is not configured: NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set'
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return 'SUPABASE_SERVICE_ROLE_KEY is not set'
  return vapidKeyError()
}

function ensureVapid() {
  if (vapidReady) return
  webpush.setVapidDetails(vapidSubject(), vapidPublicKey(), vapidPrivateKey())
  vapidReady = true
}

/** The signed-in user from `Authorization: Bearer <supabase access token>`, or null. */
export async function getRequestUser(req: Request): Promise<User | null> {
  const auth = req.headers.get('authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (!token) return null
  const { data, error } = await supabaseAdmin().auth.getUser(token)
  if (error || !data?.user) return null
  return data.user
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export interface BrowserSubscription {
  endpoint: string
  expirationTime?: number | null
  keys: { p256dh: string; auth: string }
}

// The server POSTs to whatever endpoint a browser hands us, so only accept
// the browser vendors' push services (otherwise: server-side request forgery).
const PUSH_SERVICE_HOSTS = ['googleapis.com', 'mozilla.com', 'mozaws.net', 'windows.com', 'apple.com']

export function parseSubscription(input: unknown): BrowserSubscription | null {
  if (!input || typeof input !== 'object') return null
  const s = input as Record<string, any>
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 2048) return null
  let url: URL
  try {
    url = new URL(s.endpoint)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (!PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null
  const p256dh = s.keys?.p256dh
  const authKey = s.keys?.auth
  if (typeof p256dh !== 'string' || typeof authKey !== 'string') return null
  if (p256dh.length > 200 || authKey.length > 100) return null
  return {
    endpoint: s.endpoint,
    expirationTime: typeof s.expirationTime === 'number' ? s.expirationTime : null,
    keys: { p256dh, auth: authKey },
  }
}

/** Save (or move to this user) a device subscription. */
export async function saveSubscription(userId: string, sub: BrowserSubscription, userAgent: string | null, label?: string | null) {
  return supabaseAdmin()
    .from('push_subscriptions')
    .upsert(
      {
        user_id: userId,
        subscription: sub,
        user_agent: userAgent?.slice(0, 300) ?? null,
        device_label: label?.slice(0, 60) || deviceLabelFromUA(userAgent),
        failure_count: 0,
        last_error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    )
}

export function deviceLabelFromUA(ua: string | null): string {
  if (!ua) return 'Browser'
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iPhone/iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Device'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /SamsungBrowser/.test(ua)
      ? 'Samsung Internet'
      : /Firefox|FxiOS/.test(ua)
        ? 'Firefox'
        : /Chrome|CriOS/.test(ua)
          ? 'Chrome'
          : /Safari/.test(ua)
            ? 'Safari'
            : 'Browser'
  return `${browser} on ${os}`
}

// ── Read tokens (lets the service worker mark a notification read) ──────────

function readKey(): string {
  return process.env.VAPID_PRIVATE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

export function signReadToken(notificationId: string): string {
  return createHmac('sha256', readKey()).update(`notif-read:${notificationId}`).digest('base64url').slice(0, 32)
}

export function verifyReadToken(notificationId: string, token: string): boolean {
  if (!readKey() || typeof token !== 'string') return false
  const a = Buffer.from(signReadToken(notificationId))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

// ── Dispatch ────────────────────────────────────────────────────────────────

interface NotificationToSend {
  id: string
  user_id: string
  type: string
  title: string
  body: string
  url: string
  entity_id: string | null
  attempts: number
  created_at: string
}

interface SubscriptionRow {
  id: string
  user_id: string
  subscription: BrowserSubscription
  failure_count: number
}

export interface DispatchResult {
  claimed: number
  sent: number
  partial: number
  failed: number
  noDevice: number
  retrying: number
  removedSubscriptions: number
}

const MAX_ATTEMPTS = 3
const DROP_SUBSCRIPTION_AFTER_FAILURES = 10
// Event notifications are worth sending urgently; daily reminders are not.
const URGENT_TYPES = new Set(['job_assigned', 'booking_assigned', 'job_rescheduled', 'job_cancelled', 'booking_new', 'test'])

/**
 * Send queued notifications. Rows are claimed atomically (notif_claim_batch),
 * so overlapping runs never send the same notification twice.
 */
export async function dispatchPending(opts: { ids?: string[]; limit?: number } = {}): Promise<DispatchResult> {
  ensureVapid()
  const db = supabaseAdmin()
  const result: DispatchResult = { claimed: 0, sent: 0, partial: 0, failed: 0, noDevice: 0, retrying: 0, removedSubscriptions: 0 }

  const { data: claimed, error } = await db.rpc('notif_claim_batch', {
    p_limit: opts.limit ?? 100,
    p_ids: opts.ids ?? null,
  })
  if (error) throw new Error(`notif_claim_batch failed: ${error.message}`)
  const rows = (claimed || []) as NotificationToSend[]
  result.claimed = rows.length
  if (!rows.length) return result

  const userIds = [...new Set(rows.map((r) => r.user_id))]
  const { data: subs, error: subError } = await db
    .from('push_subscriptions')
    .select('id, user_id, subscription, failure_count')
    .in('user_id', userIds)
  if (subError) throw new Error(`Loading subscriptions failed: ${subError.message}`)

  const subsByUser = new Map<string, SubscriptionRow[]>()
  for (const s of (subs || []) as SubscriptionRow[]) {
    const list = subsByUser.get(s.user_id) || []
    list.push(s)
    subsByUser.set(s.user_id, list)
  }
  const deadSubs = new Set<string>()

  // A few at a time keeps a large morning batch inside the function time limit
  // without opening hundreds of connections at once.
  for (let i = 0; i < rows.length; i += 10) {
    await Promise.all(rows.slice(i, i + 10).map((n) => sendOne(n)))
  }

  async function sendOne(n: NotificationToSend) {
    const targets = (subsByUser.get(n.user_id) || []).filter((s) => !deadSubs.has(s.id))
    if (!targets.length) {
      result.noDevice++
      await db
        .from('notifications')
        .update({ status: 'no_device', last_error: 'No device has notifications turned on' })
        .eq('id', n.id)
      return
    }

    const payload = JSON.stringify({
      id: n.id,
      title: n.title,
      body: n.body,
      url: n.url,
      tag: n.entity_id ? `${n.type}:${n.entity_id}` : n.type,
      ts: new Date(n.created_at).getTime(),
      readToken: signReadToken(n.id),
    })

    let ok = 0
    let failed = 0
    let retryable = false
    const errors: string[] = []

    await Promise.all(
      targets.map(async (s) => {
        try {
          await webpush.sendNotification(s.subscription as any, payload, {
            TTL: URGENT_TYPES.has(n.type) ? 24 * 3600 : 12 * 3600,
            urgency: (URGENT_TYPES.has(n.type) ? 'high' : 'normal') as 'high' | 'normal',
          })
          ok++
          await db
            .from('push_subscriptions')
            .update({ last_success_at: new Date().toISOString(), failure_count: 0, last_error: null })
            .eq('id', s.id)
        } catch (err: any) {
          failed++
          const code: number | undefined = err?.statusCode
          const message = `${code ?? 'network'}: ${String(err?.body || err?.message || err).slice(0, 200)}`
          errors.push(message)
          // 404/410: the browser unsubscribed or the subscription expired.
          // 401/403: callers check pushConfigError() first, so our keys are a valid
          // pair; the device subscribed with an older key and can never receive.
          // The browser re-subscribes with the current key on its next visit.
          if (
            code === 404 ||
            code === 410 ||
            code === 401 ||
            code === 403 ||
            s.failure_count + 1 >= DROP_SUBSCRIPTION_AFTER_FAILURES
          ) {
            deadSubs.add(s.id)
            result.removedSubscriptions++
            await db.from('push_subscriptions').delete().eq('id', s.id)
          } else {
            if (code === undefined || code === 429 || code >= 500) retryable = true
            await db
              .from('push_subscriptions')
              .update({ failure_count: s.failure_count + 1, last_error: message })
              .eq('id', s.id)
          }
          console.error(`[push] notification ${n.id} → subscription ${s.id} failed: ${message}`)
        }
      })
    )

    if (ok > 0) {
      if (failed > 0) result.partial++
      else result.sent++
      await db
        .from('notifications')
        .update({
          status: failed > 0 ? 'partial' : 'sent',
          sent_at: new Date().toISOString(),
          devices_sent: ok,
          devices_failed: failed,
          last_error: errors.length ? errors.join(' | ').slice(0, 500) : null,
        })
        .eq('id', n.id)
    } else if (retryable && n.attempts < MAX_ATTEMPTS) {
      result.retrying++
      await db
        .from('notifications')
        .update({
          status: 'pending',
          next_attempt_at: new Date(Date.now() + n.attempts * 5 * 60_000).toISOString(),
          devices_failed: failed,
          last_error: errors.join(' | ').slice(0, 500),
        })
        .eq('id', n.id)
    } else {
      result.failed++
      await db
        .from('notifications')
        .update({
          status: 'failed',
          devices_failed: failed,
          last_error: (errors.join(' | ') || 'All devices failed').slice(0, 500),
        })
        .eq('id', n.id)
    }
  }

  return result
}
