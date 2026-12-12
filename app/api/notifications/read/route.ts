export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { supabaseAdmin, verifyReadToken } from '@/lib/push/server'

// Marks a notification read when the user taps it. Called by the service
// worker, which has no session: the HMAC token in the push payload proves the
// caller received that notification. (In the app, pages update read_at
// directly through Supabase, which RLS limits to the user's own rows.)
export async function POST(req: Request) {
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!/^[0-9a-f-]{36}$/i.test(id) || !verifyReadToken(id, body?.token)) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 403 })
  }

  await supabaseAdmin()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id)
    .is('read_at', null)
  return NextResponse.json({ success: true })
}
