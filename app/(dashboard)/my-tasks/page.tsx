'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, ChevronDown, Plus, RotateCcw } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard-layout'
import { useAuth } from '@/lib/auth-context'
import { supabase } from '@/lib/supabase'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { AddTaskSheet } from '@/components/my-tasks/AddTaskSheet'
import { OverviewCard } from '@/components/my-tasks/OverviewCard'
import { TaskCard } from '@/components/my-tasks/TaskCard'
import { periodDate, Task, todayString } from '@/components/my-tasks/task-utils'

type CompletionRow = { task_id: string; period_date: string }

export default function MyTasksPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()

  const [orgId,        setOrgId]        = useState('')
  const [accessReady,  setAccessReady]  = useState(false)   // true once org+role resolved

  const [tasks,        setTasks]        = useState<Task[]>([])
  const [completions,  setCompletions]  = useState<CompletionRow[]>([])
  const [loading,      setLoading]      = useState(true)
  const [error,        setError]        = useState(false)
  const [frequency,    setFrequency]    = useState('daily')
  const [range,        setRange]        = useState('week')
  const [sheetOpen,    setSheetOpen]    = useState(false)
  const [editing,      setEditing]      = useState<Task | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [collapsedFab, setCollapsedFab] = useState(false)

  // ── Redirect if not logged in ────────────────────────────────────────────
  useEffect(() => {
    if (!authLoading && !user) router.replace('/login')
  }, [authLoading, user, router])

  // ── Collapse FAB on scroll ───────────────────────────────────────────────
  useEffect(() => {
    const onScroll = () => setCollapsedFab(window.scrollY > 150)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // ── Resolve org + role ───────────────────────────────────────────────────
  // Pattern copied from team page:
  //   1. Try memberships first (members & admins have a row here)
  //   2. If no membership row found, check organizations.owner_id
  //      (org owners sometimes have no memberships row)
  // If the user is a technician, bounce them out.
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false

    async function resolveAccess() {
      // Step 1 — memberships
      const { data: mem, error: memErr } = await supabase
        .from('memberships')
        .select('org_id, role')
        .eq('user_id', user!.id)
        .maybeSingle()           // maybeSingle: returns null instead of error when no row

      if (cancelled) return

      if (mem) {
        // User has a memberships row
        if (!['admin', 'member'].includes(mem.role)) {
          // Technician — no access
          toast.error("My Tasks is not available for your role")
          router.replace('/dashboard')
          return
        }
        setOrgId(mem.org_id)
        setAccessReady(true)
        return
      }

      // Step 2 — no memberships row: check if user is an org owner
      // Same fallback the team page uses
      if (memErr && memErr.code !== 'PGRST116') {
        // Real unexpected error
        toast.error('Could not verify access')
        router.replace('/dashboard')
        return
      }

      const { data: org, error: orgErr } = await supabase
        .from('organizations')
        .select('id')
        .eq('owner_id', user!.id)
        .maybeSingle()

      if (cancelled) return

      if (org?.id) {
        // Org owner with no memberships row — treat as admin
        setOrgId(org.id)
        setAccessReady(true)
        return
      }

      // Not found anywhere — no access
      if (!orgErr) {
        toast.error("My Tasks is not available for your role")
      }
      router.replace('/dashboard')
    }

    resolveAccess()
    return () => { cancelled = true }
  }, [user?.id, router])

  // ── Load tasks + completions ─────────────────────────────────────────────
  const load = useCallback(async () => {
    if (!user?.id || !orgId) return
    setLoading(true)
    setError(false)
    try {
      const start = new Date()
      start.setDate(start.getDate() - 180)
      const startKey = todayStringAt(start)

      const [taskResult, completionResult] = await Promise.all([
        supabase
          .from('my_tasks_with_streaks')
          .select('*')
          .eq('user_id', user.id)
          .eq('org_id', orgId)
          .order('created_at', { ascending: false }),
        supabase
          .from('my_task_completions')
          .select('task_id, period_date')
          .eq('user_id', user.id)
          .gte('period_date', startKey),
      ])

      if (taskResult.error)      throw taskResult.error
      if (completionResult.error) throw completionResult.error

      setTasks((taskResult.data ?? []) as Task[])
      setCompletions((completionResult.data ?? []) as CompletionRow[])
    } catch {
      setError(true)
      toast.error('Failed to load tasks')
    } finally {
      setLoading(false)
    }
  }, [user?.id, orgId])

  useEffect(() => { load() }, [load])

  // ── Derived state ────────────────────────────────────────────────────────
  const activeTasks  = tasks.filter(t =>  t.is_active)
  const archivedTasks = tasks.filter(t => !t.is_active)
  const today        = todayString()

  const currentDone = (task: Task) =>
    task.frequency === 'one_time'
      ? task.total_completions > 0
      : completions.some(c => c.task_id === task.id && c.period_date === periodDate(task.frequency))

  const daily = activeTasks.filter(t => t.frequency === 'daily')

  const chartPoints = useMemo(() => {
    const count = range === 'day' ? 7 : range === 'week' ? 14 : 30
    return Array.from({ length: count }, (_, i) => {
      const d = new Date()
      d.setDate(d.getDate() - count + 1 + i)
      const date     = todayStringAt(d)
      const completed = daily.filter(t =>
        completions.some(c => c.task_id === t.id && c.period_date === date)
      ).length
      return { date, score: daily.length ? Math.round(completed / daily.length * 100) : 0 }
    })
  }, [range, daily, completions])

  const thisMonthKey  = today.slice(0, 7)
  const lastMonthKey  = (() => {
    const d = new Date(); d.setMonth(d.getMonth() - 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })()
  const thisMonth  = daily.length
    ? daily.filter(t => completions.some(c => c.task_id === t.id && c.period_date.slice(0, 7) === thisMonthKey)).length / daily.length * 100
    : 0
  const lastMonth  = daily.length
    ? daily.filter(t => completions.some(c => c.task_id === t.id && c.period_date.slice(0, 7) === lastMonthKey)).length / daily.length * 100
    : 0
  const monthChange = Math.round(thisMonth - lastMonth)

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handleComplete = async () => { await load() }
  const saveTask       = () => { setEditing(null); void load() }
  const openAdd        = () => { setEditing(null); setSheetOpen(true) }

  const remove = async () => {
    if (!deleteTarget) return
    const { error } = await supabase
      .from('my_tasks')
      .delete()
      .eq('id', deleteTarget.id)
      .eq('user_id', user?.id)
    if (error) toast.error('Could not delete task')
    else { toast.success('Task deleted'); void load() }
    setDeleteTarget(null)
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <DashboardLayout>
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 pb-28 sm:px-6">

        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium text-primary">
              <Activity className="size-4" />
              YOUR ROUTINE
            </div>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">My Tasks</h1>
            <p className="mt-1 text-muted-foreground">Small steps. Real momentum.</p>
          </div>
        </header>

        <OverviewCard
          tasks={activeTasks}
          todayDone={new Set(daily.filter(currentDone).map(t => t.id))}
          points={chartPoints}
          range={range}
          onRangeChange={setRange}
          monthChange={monthChange}
        />

        {error && (
          <Card>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <p>We couldn&apos;t load your tasks. Your last view may still be available.</p>
              <Button variant="outline" onClick={load}>
                <RotateCcw className="mr-2 size-4" /> Retry
              </Button>
            </CardContent>
          </Card>
        )}

        <Tabs value={frequency} onValueChange={setFrequency}>
          <TabsList className="grid w-full grid-cols-4 sm:w-[520px]">
            {(['daily', 'weekly', 'monthly', 'one_time'] as const).map(tab => (
              <TabsTrigger key={tab} value={tab}>
                {tab === 'one_time' ? 'One-time' : tab.charAt(0).toUpperCase() + tab.slice(1)}
                <span className="ml-1 text-xs">
                  {activeTasks.filter(t => t.frequency === tab).length}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>

          {(['daily', 'weekly', 'monthly', 'one_time'] as const).map(tab => (
            <TabsContent key={tab} value={tab} className="mt-4 flex flex-col gap-3">
              {loading || authLoading || !accessReady ? (
                Array.from({ length: 3 }, (_, i) => (
                  <div key={i} className="flex items-center gap-4 rounded-xl border border-l-4 p-4">
                    <Skeleton className="size-12 rounded-xl" />
                    <div className="flex-1">
                      <Skeleton className="mb-2 h-4 w-1/3" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                    <Skeleton className="size-12 rounded-full" />
                  </div>
                ))
              ) : activeTasks.filter(t => t.frequency === tab).length ? (
                activeTasks.filter(t => t.frequency === tab).map(task => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    done={currentDone(task)}
                    onComplete={handleComplete}
                    onEdit={t => { setEditing(t); setSheetOpen(true) }}
                    onDelete={setDeleteTarget}
                  />
                ))
              ) : (
                <div className="rounded-2xl border border-dashed p-10 text-center">
                  <div className="mx-auto grid size-14 place-items-center rounded-full bg-indigo-50 text-2xl">
                    {tab === 'daily' ? '🚀' : '✅'}
                  </div>
                  <h2 className="mt-4 text-lg font-semibold">
                    No {tab.replace('_', ' ')} tasks yet
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Add your first task to start building streaks
                  </p>
                  <Button className="mt-5" onClick={openAdd}>
                    <Plus className="mr-2 size-4" /> Add task
                  </Button>
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>

        {archivedTasks.length > 0 && (
          <Collapsible open={archivedOpen} onOpenChange={setArchivedOpen}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" className="w-full justify-between text-muted-foreground">
                Archived tasks ({archivedTasks.length})
                <ChevronDown className={`size-4 transition-transform ${archivedOpen ? 'rotate-180' : ''}`} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-3">
              {archivedTasks.map(task => (
                <div key={task.id} className="rounded-xl border p-4 opacity-70">
                  <p className="font-medium">{task.icon} {task.title}</p>
                  <p className="text-xs text-muted-foreground">Archived · {task.frequency}</p>
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}

      </main>

      {/* FAB */}
      <Button
        onClick={openAdd}
        aria-label="Add task"
        className={`fixed bottom-20 right-5 z-30 rounded-full shadow-lg transition-all sm:bottom-6 ${
          collapsedFab ? 'size-14' : 'h-14 px-5'
        }`}
      >
        <Plus className="size-5" />
        {!collapsedFab && <span className="ml-2">Add Task</span>}
      </Button>

      <AddTaskSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        task={editing}
        userId={user?.id ?? ''}
        orgId={orgId}
        onSaved={saveTask}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this task?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the task and its completion history and streak.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>Delete task</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </DashboardLayout>
  )
}

function todayStringAt(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
