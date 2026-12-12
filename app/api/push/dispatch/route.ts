export const runtime = 'nodejs'
export const maxDuration = 60

import { NextResponse } from 'next/server'
import { isCronAuthorized } from '@/lib/cron-auth'
import { dispatchPending, pushConfigError } from '@/lib/push/server'

// Sends queued notifications. Called by the database (pg_net) right after
// notifications are queued, and every 5 minutes for retries. Requires
// PUSH_DISPATCH_SECRET (the same value is stored in Supabase Vault).
async function handle(req: Request) {
  if (!isCronAuthorized(req, process.env.PUSH_DISPATCH_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const configError = pushConfigError()
  if (configError) {
    console.error('[push/dispatch]', configError)
    return NextResponse.json({ error: configError }, { status: 503 })
  }

  try {
    // Several batches per call, stopping well inside the time limit.
    const started = Date.now()
    const total = { claimed: 0, sent: 0, partial: 0, failed: 0, noDevice: 0, retrying: 0, removedSubscriptions: 0 }
    while (Date.now() - started < 40_000) {
      const r = await dispatchPending({ limit: 100 })
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k]
      if (r.claimed < 100) break
    }
    return NextResponse.json(total)
  } catch (err) {
    console.error('[push/dispatch] failed:', err)
    return NextResponse.json({ error: 'Dispatch failed' }, { status: 500 })
  }
}

export const POST = handle
export const GET = handle
