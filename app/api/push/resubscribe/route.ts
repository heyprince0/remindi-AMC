export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { parseSubscription, saveSubscription, supabaseAdmin } from '@/lib/push/server'

// Called by the service worker on `pushsubscriptionchange`, where there is no
// signed-in session. The old endpoint is an unguessable URL only that device
// knows, so it identifies the user; the new subscription replaces it.
export async function POST(req: Request) {
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const oldEndpoint = typeof body?.oldEndpoint === 'string' ? body.oldEndpoint : ''
  const sub = parseSubscription(body?.subscription)
  if (!oldEndpoint || !sub) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const db = supabaseAdmin()
  const { data: old } = await db
    .from('push_subscriptions')
    .select('id, user_id, device_label')
    .eq('endpoint', oldEndpoint)
    .maybeSingle()
  if (!old) return NextResponse.json({ error: 'Unknown subscription' }, { status: 404 })

  const { error } = await saveSubscription(old.user_id, sub, req.headers.get('user-agent'), old.device_label)
  if (error) return NextResponse.json({ error: 'Could not save subscription' }, { status: 500 })
  if (sub.endpoint !== oldEndpoint) await db.from('push_subscriptions').delete().eq('id', old.id)

  return NextResponse.json({ success: true })
}
