import { timingSafeEqual } from 'crypto'

/**
 * True when the request carries the secret (CRON_SECRET by default), in any
 * of the forms schedulers commonly send it:
 *   Authorization: Bearer <secret>   (Vercel Cron, pg_net)
 *   x-internal-secret: <secret>
 *   ?secret=<secret>                 (URL-only cron services)
 */
export function isCronAuthorized(req: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false

  const auth = req.headers.get('authorization') || ''
  const candidates = [
    auth.startsWith('Bearer ') ? auth.slice(7) : '',
    req.headers.get('x-internal-secret') || '',
    new URL(req.url).searchParams.get('secret') || '',
  ]
  return candidates.some((c) => c !== '' && safeEqual(c, secret))
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}
