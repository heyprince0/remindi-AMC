export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { dispatchPending, getRequestUser, pushConfigError, supabaseAdmin } from '@/lib/push/server'

const MAX_TESTS_PER_10_MIN = 5

// Send a test notification to the signed-in user's own devices only.
export async function POST(req: Request) {
  const configError = pushConfigError()
  if (configError) return NextResponse.json({ error: configError }, { status: 503 })

  const user = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const db = supabaseAdmin()

  const { count } = await db
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('type', 'test')
    .gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
  if ((count ?? 0) >= MAX_TESTS_PER_10_MIN) {
    return NextResponse.json({ error: 'Too many test notifications. Try again in a few minutes.' }, { status: 429 })
  }

  const { data: membership } = await db.from('memberships').select('org_id').eq('user_id', user.id).maybeSingle()

  const { data: row, error } = await db
    .from('notifications')
    .insert({
      user_id: user.id,
      org_id: membership?.org_id ?? null,
      audience: 'any',
      type: 'test',
      title: 'Remindi test notification',
      body: 'Notifications are working on this device.',
      url: '/notifications',
      dedupe_key: `test:${user.id}:${Date.now()}`,
    })
    .select('id')
    .single()
  if (error || !row) {
    console.error('[push/test] insert failed:', error)
    return NextResponse.json({ error: 'Could not create the test notification' }, { status: 500 })
  }

  try {
    const result = await dispatchPending({ ids: [row.id] })
    const { data: final } = await db
      .from('notifications')
      .select('status, devices_sent, devices_failed, last_error')
      .eq('id', row.id)
      .single()
    return NextResponse.json({ success: true, notification: final, result })
  } catch (err) {
    console.error('[push/test] dispatch failed:', err)
    return NextResponse.json({ error: 'Sending failed' }, { status: 500 })
  }
}
