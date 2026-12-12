export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { getRequestUser, parseSubscription, pushConfigError, saveSubscription, supabaseAdmin } from '@/lib/push/server'

// Save this device's push subscription for the signed-in user.
// The user always comes from the access token, never from the request body.
export async function POST(req: Request) {
  const configError = pushConfigError()
  if (configError) return NextResponse.json({ error: configError }, { status: 503 })

  const user = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const sub = parseSubscription(body?.subscription)
  if (!sub) return NextResponse.json({ error: 'Invalid push subscription' }, { status: 400 })

  const { error } = await saveSubscription(user.id, sub, req.headers.get('user-agent'), body?.deviceLabel)
  if (error) {
    console.error('[push/subscribe] save failed:', error)
    return NextResponse.json({ error: 'Could not save subscription' }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}

// Remove one device (by endpoint) for the signed-in user.
export async function DELETE(req: Request) {
  const user = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const db = supabaseAdmin().from('push_subscriptions').delete().eq('user_id', user.id)
  const { error } =
    typeof body?.id === 'string'
      ? await db.eq('id', body.id)
      : typeof body?.endpoint === 'string'
        ? await db.eq('endpoint', body.endpoint)
        : { error: { message: 'id or endpoint is required' } }

  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ success: true })
}
