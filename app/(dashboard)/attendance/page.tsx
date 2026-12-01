'use client'

import { useEffect, useState, useMemo } from 'react'
import { DashboardLayout } from '@/components/dashboard-layout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Table, TableBody, TableCell,
  TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth-context'
import { TechnicianAttendanceCalendar } from '@/components/technician-attendance-calendar'
import {
  Users, CalendarDays, ChevronDown, ChevronRight,
  Trash2, Loader2, Search, CheckCircle2, ArrowLeft,
  UserPlus, ClipboardList, Wrench, User,
} from 'lucide-react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'

// ── Types ─────────────────────────────────────────────────────────────────────

interface TechRow {
  id: string
  name: string
  phone: string | null
  status: string
  thisMonthCount: number
  lastSeen: string | null
}

interface PersonRow {
  id: string
  name: string
  phone: string | null
  thisMonthCount: number
  lastSeen: string | null
}

interface TodayRecord {
  id: string
  attendance_date: string
  time: string         // scanned_at or logged_at
  name: string
  kind: 'technician' | 'person'
  source_id: string    // technician_id or person_id
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

const TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric', minute: '2-digit', hour12: true,
})

// ── Component ─────────────────────────────────────────────────────────────────

export default function AttendancePage() {
  const { user, role } = useAuth()
  const router = useRouter()

  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [technicians, setTechnicians]   = useState<TechRow[]>([])
  const [persons, setPersons]           = useState<PersonRow[]>([])
  const [loading, setLoading]           = useState(true)
  const [expandedId, setExpandedId]     = useState<string | null>(null)
  const [search, setSearch]             = useState('')
  const [tab, setTab]                   = useState<'technicians' | 'persons'>('technicians')

  // Today's combined log
  const [todayRecords, setTodayRecords] = useState<TodayRecord[]>([])
  const [loadingToday, setLoadingToday] = useState(false)

  // Delete
  const [deleteTarget, setDeleteTarget] = useState<TodayRecord | null>(null)
  const [deleting, setDeleting]         = useState(false)

  // ── Add Person dialog ─────────────────────────────────────────
  const [addPersonOpen, setAddPersonOpen] = useState(false)
  const [newName, setNewName]             = useState('')
  const [newPhone, setNewPhone]           = useState('')
  const [savingPerson, setSavingPerson]   = useState(false)

  // ── Manual Log dialog ─────────────────────────────────────────
  const [manualLogOpen, setManualLogOpen] = useState(false)
  const [logKind, setLogKind]             = useState<'technician' | 'person'>('technician')
  const [logTargetId, setLogTargetId]     = useState('')
  const [logDate, setLogDate]             = useState(todayIST())
  const [savingLog, setSavingLog]         = useState(false)

  // Guard
  useEffect(() => {
    if (role && role !== 'admin' && role !== 'owner') {
      toast.error("You don't have permission to view attendance")
      router.push('/')
    }
  }, [role, router])

  // Load org ID
  useEffect(() => {
    if (user?.id) {
      supabase
        .from('memberships')
        .select('org_id')
        .eq('user_id', user.id)
        .single()
        .then(({ data }) => { if (data?.org_id) setCurrentOrgId(data.org_id) })
    }
  }, [user?.id])

  // ── Load technicians with monthly counts ──────────────────────
  const loadTechnicians = async (orgId: string) => {
    const now       = new Date()
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0]

    const [{ data: techs }, { data: att }] = await Promise.all([
      supabase.from('technicians').select('id, name, phone, status').eq('org_id', orgId).order('name'),
      supabase.from('technician_attendance')
        .select('technician_id, attendance_date')
        .eq('org_id', orgId)
        .gte('attendance_date', monthStart)
        .lte('attendance_date', monthEnd),
    ])

    if (!techs) return

    const countMap   = new Map<string, number>()
    const lastSeenMap = new Map<string, string>()
    for (const a of att ?? []) {
      const tid = a.technician_id as string
      countMap.set(tid, (countMap.get(tid) ?? 0) + 1)
      const ex = lastSeenMap.get(tid)
      if (!ex || a.attendance_date > ex) lastSeenMap.set(tid, a.attendance_date as string)
    }

    setTechnicians(techs.map((t) => ({
      id: t.id, name: t.name, phone: t.phone, status: t.status,
      thisMonthCount: countMap.get(t.id) ?? 0,
      lastSeen: lastSeenMap.get(t.id) ?? null,
    })))
  }

  // ── Load persons with monthly counts ─────────────────────────
  const loadPersons = async (orgId: string) => {
    const now        = new Date()
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0]

    const [{ data: ppl }, { data: logs }] = await Promise.all([
      supabase.from('attendance_persons').select('id, name, phone').eq('org_id', orgId).order('name'),
      supabase.from('attendance_persons_log')
        .select('person_id, attendance_date')
        .eq('org_id', orgId)
        .gte('attendance_date', monthStart)
        .lte('attendance_date', monthEnd),
    ])

    if (!ppl) return

    const countMap   = new Map<string, number>()
    const lastSeenMap = new Map<string, string>()
    for (const l of logs ?? []) {
      const pid = l.person_id as string
      countMap.set(pid, (countMap.get(pid) ?? 0) + 1)
      const ex = lastSeenMap.get(pid)
      if (!ex || l.attendance_date > ex) lastSeenMap.set(pid, l.attendance_date as string)
    }

    setPersons(ppl.map((p) => ({
      id: p.id, name: p.name, phone: p.phone,
      thisMonthCount: countMap.get(p.id) ?? 0,
      lastSeen: lastSeenMap.get(p.id) ?? null,
    })))
  }

  const loadAll = async (orgId: string) => {
    setLoading(true)
    await Promise.all([loadTechnicians(orgId), loadPersons(orgId)])
    setLoading(false)
  }

  useEffect(() => { if (currentOrgId) loadAll(currentOrgId) }, [currentOrgId])

  // ── Load today's combined check-ins ──────────────────────────
  const loadToday = async (orgId: string) => {
    setLoadingToday(true)
    const today = todayIST()

    const [{ data: techAtt }, { data: persAtt }] = await Promise.all([
      supabase
        .from('technician_attendance')
        .select('id, attendance_date, scanned_at, technician_id, technicians(name)')
        .eq('org_id', orgId)
        .eq('attendance_date', today)
        .order('scanned_at', { ascending: false }),
      supabase
        .from('attendance_persons_log')
        .select('id, attendance_date, logged_at, person_id, attendance_persons(name)')
        .eq('org_id', orgId)
        .eq('attendance_date', today)
        .order('logged_at', { ascending: false }),
    ])

    const techRows: TodayRecord[] = (techAtt ?? []).map((r: any) => ({
      id: r.id,
      attendance_date: r.attendance_date,
      time: r.scanned_at,
      name: r.technicians?.name ?? 'Unknown',
      kind: 'technician',
      source_id: r.technician_id,
    }))

    const persRows: TodayRecord[] = (persAtt ?? []).map((r: any) => ({
      id: r.id,
      attendance_date: r.attendance_date,
      time: r.logged_at,
      name: r.attendance_persons?.name ?? 'Unknown',
      kind: 'person',
      source_id: r.person_id,
    }))

    // Merge and sort by time descending
    const all = [...techRows, ...persRows].sort(
      (a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()
    )
    setTodayRecords(all)
    setLoadingToday(false)
  }

  useEffect(() => { if (currentOrgId) loadToday(currentOrgId) }, [currentOrgId])

  // Summary
  const totalDaysThisMonth = useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  }, [])

  // Search filter
  const filteredTechs   = useMemo(() =>
    !search.trim() ? technicians : technicians.filter((t) => t.name.toLowerCase().includes(search.toLowerCase())),
    [technicians, search])

  const filteredPersons = useMemo(() =>
    !search.trim() ? persons : persons.filter((p) => p.name.toLowerCase().includes(search.toLowerCase())),
    [persons, search])

  // ── Delete ────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (!deleteTarget || !currentOrgId) return
    setDeleting(true)
    try {
      const table = deleteTarget.kind === 'technician'
        ? 'technician_attendance'
        : 'attendance_persons_log'

      const { error } = await supabase
        .from(table)
        .delete()
        .eq('id', deleteTarget.id)
        .eq('org_id', currentOrgId)

      if (error) throw error
      toast.success('Record deleted')
      setTodayRecords((prev) => prev.filter((r) => r.id !== deleteTarget.id))
      setDeleteTarget(null)
    } catch (err) {
      console.error(err)
      toast.error('Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  // ── Add Person (attendance_persons only — NOT technicians) ────
  const handleAddPerson = async () => {
    if (!currentOrgId || !newName.trim()) return
    setSavingPerson(true)
    try {
      const { error } = await supabase.from('attendance_persons').insert({
        org_id: currentOrgId,
        name: newName.trim(),
        phone: newPhone.trim() || null,
      })
      if (error) throw error
      toast.success(`${newName.trim()} added`)
      setNewName(''); setNewPhone(''); setAddPersonOpen(false)
      await loadPersons(currentOrgId)
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to add person')
    } finally {
      setSavingPerson(false)
    }
  }

  // ── Manual Attendance Log ─────────────────────────────────────
  const handleManualLog = async () => {
    if (!currentOrgId || !logTargetId || !logDate) return
    setSavingLog(true)
    try {
      if (logKind === 'technician') {
        const { error } = await supabase.from('technician_attendance').upsert(
          { org_id: currentOrgId, technician_id: logTargetId, attendance_date: logDate, scanned_at: new Date().toISOString() },
          { onConflict: 'technician_id,attendance_date', ignoreDuplicates: true }
        )
        if (error) throw error
      } else {
        const { error } = await supabase.from('attendance_persons_log').upsert(
          { org_id: currentOrgId, person_id: logTargetId, attendance_date: logDate, logged_at: new Date().toISOString() },
          { onConflict: 'person_id,attendance_date', ignoreDuplicates: true }
        )
        if (error) throw error
      }
      toast.success('Attendance logged')
      setLogTargetId(''); setLogDate(todayIST()); setManualLogOpen(false)
      await Promise.all([loadToday(currentOrgId), loadAll(currentOrgId)])
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to log attendance')
    } finally {
      setSavingLog(false)
    }
  }

  // ── Shared monthly card renderer ──────────────────────────────
  function MonthlyCard({
    id, name, thisMonthCount, expandKey,
    renderCalendar,
  }: {
    id: string; name: string; thisMonthCount: number
    expandKey: string; renderCalendar: () => React.ReactNode
  }) {
    const isExpanded = expandedId === expandKey
    const pct = Math.round((thisMonthCount / totalDaysThisMonth) * 100)
    return (
      <Card className="overflow-hidden">
        <button type="button" onClick={() => setExpandedId(isExpanded ? null : expandKey)} className="w-full text-left">
          <CardContent className="p-4">
            <div className="flex items-center gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
                <span className="text-sm font-semibold text-primary">{name.charAt(0)}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{name}</p>
                <div className="mt-2 flex items-center gap-3">
                  <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {thisMonthCount}/{totalDaysThisMonth} days
                  </span>
                </div>
              </div>
              <div className="shrink-0 text-muted-foreground">
                {isExpanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </div>
            </div>
          </CardContent>
        </button>
        {isExpanded && (
          <div className="border-t border-border px-4 pb-4 pt-3">
            {renderCalendar()}
          </div>
        )}
      </Card>
    )
  }

  // ── Render ────────────────────────────────────────────────────
  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Button variant="ghost" size="icon" className="shrink-0 -ml-2 mt-0.5"
              onClick={() => router.push('/technicians')} aria-label="Back">
              <ArrowLeft className="size-5" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold">Attendance</h1>
              <p className="text-sm text-muted-foreground mt-0.5">
                Track daily check-ins for all staff
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={() => {
              setLogKind('technician'); setLogTargetId(''); setLogDate(todayIST()); setManualLogOpen(true)
            }}>
              <ClipboardList className="size-4 mr-1.5" />
              <span className="hidden sm:inline">Log Attendance</span>
              <span className="sm:hidden">Log</span>
            </Button>
            <Button size="sm" onClick={() => { setNewName(''); setNewPhone(''); setAddPersonOpen(true) }}>
              <UserPlus className="size-4 mr-1.5" />
              <span className="hidden sm:inline">Add Person</span>
              <span className="sm:hidden">Add</span>
            </Button>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-3 gap-3">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-primary mb-1">
                <Users className="size-4" />
                <p className="text-xs font-medium">Total Staff</p>
              </div>
              <p className="text-xl font-bold">{technicians.length + persons.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {technicians.length} technicians · {persons.length} others
              </p>
            </CardContent>
          </Card>
          <Card className="border-green-200 bg-green-50/50 dark:bg-green-950/20 dark:border-green-900">
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-green-700 dark:text-green-400 mb-1">
                <CheckCircle2 className="size-4" />
                <p className="text-xs font-medium">Present Today</p>
              </div>
              <p className="text-xl font-bold text-green-800 dark:text-green-300">{todayRecords.length}</p>
              <p className="text-xs text-green-600/70 dark:text-green-500 mt-0.5">
                of {technicians.length + persons.length} staff
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-primary mb-1">
                <CalendarDays className="size-4" />
                <p className="text-xs font-medium">Work Days</p>
              </div>
              <p className="text-xl font-bold">{totalDaysThisMonth}</p>
              <p className="text-xs text-muted-foreground mt-0.5">this month</p>
            </CardContent>
          </Card>
        </div>

        {/* Today's combined log */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="size-4 text-green-600" />
              Today's Check-ins
            </CardTitle>
            <CardDescription>
              {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingToday ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : todayRecords.length === 0 ? (
              <div className="text-center py-6 text-sm text-muted-foreground border border-dashed rounded-lg">
                No check-ins yet today
              </div>
            ) : (
              <>
                {/* Desktop */}
                <div className="hidden md:block overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Time</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {todayRecords.map((r) => (
                        <TableRow key={`${r.kind}-${r.id}`}>
                          <TableCell className="font-medium">{r.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`text-[10px] px-1.5 py-0 font-normal ${
                              r.kind === 'technician'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-purple-50 text-purple-700 border-purple-200'
                            }`}>
                              {r.kind === 'technician' ? 'Technician' : 'Other'}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <span className="text-sm text-green-700 dark:text-green-400 font-medium">
                              {TIME_FMT.format(new Date(r.time))}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Button size="sm" variant="ghost"
                              className="text-red-500 hover:text-red-600 hover:bg-red-50"
                              onClick={() => setDeleteTarget(r)}>
                              <Trash2 className="size-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {/* Mobile */}
                <div className="md:hidden rounded-lg border divide-y overflow-hidden">
                  {todayRecords.map((r) => (
                    <div key={`${r.kind}-${r.id}`} className="flex items-center justify-between px-4 py-3 gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`flex size-8 shrink-0 items-center justify-center rounded-full ${
                          r.kind === 'technician' ? 'bg-blue-100' : 'bg-purple-100'
                        }`}>
                          {r.kind === 'technician'
                            ? <Wrench className="size-4 text-blue-600" />
                            : <User className="size-4 text-purple-600" />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{r.name}</p>
                          <p className="text-xs text-green-700 dark:text-green-400">
                            {TIME_FMT.format(new Date(r.time))}
                          </p>
                        </div>
                      </div>
                      <Button size="sm" variant="ghost"
                        className="text-red-500 hover:text-red-600 shrink-0"
                        onClick={() => setDeleteTarget(r)}>
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Monthly overview — tabbed */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-base font-semibold">Monthly Overview</h2>
            <div className="flex items-center gap-2">
              <div className="relative w-40">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-9 text-sm" />
              </div>
            </div>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="technicians" className="flex items-center gap-1.5">
                <Wrench className="size-3.5" />
                Technicians
                <Badge variant="secondary" className="ml-1 text-[10px] px-1 py-0">
                  {technicians.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="persons" className="flex items-center gap-1.5">
                <User className="size-3.5" />
                Other Staff
                <Badge variant="secondary" className="ml-1 text-[10px] px-1 py-0">
                  {persons.length}
                </Badge>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : tab === 'technicians' ? (
            filteredTechs.length === 0 ? (
              <div className="text-center py-8 text-sm text-muted-foreground border border-dashed rounded-lg">
                {search ? 'No technicians match your search' : 'No technicians found'}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {filteredTechs.map((t) => (
                  <MonthlyCard
                    key={t.id} id={t.id} name={t.name}
                    thisMonthCount={t.thisMonthCount}
                    expandKey={`tech-${t.id}`}
                    renderCalendar={() => <TechnicianAttendanceCalendar technicianId={t.id} />}
                  />
                ))}
              </div>
            )
          ) : (
            filteredPersons.length === 0 ? (
              <div className="text-center py-8 text-sm text-muted-foreground border border-dashed rounded-lg">
                {search
                  ? 'No people match your search'
                  : (
                    <div className="flex flex-col items-center gap-2">
                      <User className="size-8 text-muted-foreground/40" />
                      <p>No other staff added yet.</p>
                      <Button size="sm" variant="outline"
                        onClick={() => { setNewName(''); setNewPhone(''); setAddPersonOpen(true) }}>
                        <UserPlus className="size-4 mr-1.5" />
                        Add first person
                      </Button>
                    </div>
                  )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {filteredPersons.map((p) => (
                  <MonthlyCard
                    key={p.id} id={p.id} name={p.name}
                    thisMonthCount={p.thisMonthCount}
                    expandKey={`person-${p.id}`}
                    renderCalendar={() => (
                      <PersonAttendanceCalendar personId={p.id} orgId={currentOrgId!} />
                    )}
                  />
                ))}
              </div>
            )
          )}
        </div>

      </div>

      {/* ── Delete ──────────────────────────────────────────────── */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete attendance record?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove {deleteTarget?.name}&apos;s check-in for {deleteTarget?.attendance_date}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleting}
              className="bg-red-600 hover:bg-red-700">
              {deleting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Add Person ─────────────────────────────────────────── */}
      <Dialog open={addPersonOpen} onOpenChange={setAddPersonOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Person</DialogTitle>
            <DialogDescription>
              Add a non-technician staff member. They will appear in the Other Staff tab.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="add-name">Full Name <span className="text-red-500">*</span></Label>
              <Input id="add-name" placeholder="e.g. Ramesh Kumar" value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !savingPerson && handleAddPerson()} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="add-phone">Phone (optional)</Label>
              <Input id="add-phone" placeholder="e.g. 9876543210" value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !savingPerson && handleAddPerson()} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddPersonOpen(false)} disabled={savingPerson}>Cancel</Button>
            <Button onClick={handleAddPerson} disabled={!newName.trim() || savingPerson}>
              {savingPerson ? <><Loader2 className="size-4 mr-1.5 animate-spin" />Saving…</> : <><UserPlus className="size-4 mr-1.5" />Add Person</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Manual Log ─────────────────────────────────────────── */}
      <Dialog open={manualLogOpen} onOpenChange={setManualLogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Log Attendance</DialogTitle>
            <DialogDescription>Manually mark attendance for any staff member.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1.5">
              <Label>Staff Type <span className="text-red-500">*</span></Label>
              <Select value={logKind} onValueChange={(v) => { setLogKind(v as any); setLogTargetId('') }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="technician">
                    <span className="flex items-center gap-2"><Wrench className="size-4" /> Technician</span>
                  </SelectItem>
                  <SelectItem value="person">
                    <span className="flex items-center gap-2"><User className="size-4" /> Other Staff</span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>Name <span className="text-red-500">*</span></Label>
              <Select value={logTargetId} onValueChange={setLogTargetId}>
                <SelectTrigger>
                  <SelectValue placeholder={`Select ${logKind === 'technician' ? 'technician' : 'person'}`} />
                </SelectTrigger>
                <SelectContent>
                  {(logKind === 'technician' ? technicians : persons).map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="log-date">Date <span className="text-red-500">*</span></Label>
              <Input id="log-date" type="date" value={logDate} max={todayIST()}
                onChange={(e) => setLogDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualLogOpen(false)} disabled={savingLog}>Cancel</Button>
            <Button onClick={handleManualLog} disabled={!logTargetId || !logDate || savingLog}>
              {savingLog ? <><Loader2 className="size-4 mr-1.5 animate-spin" />Logging…</> : <><ClipboardList className="size-4 mr-1.5" />Log Attendance</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </DashboardLayout>
  )
}

// ── Person Attendance Calendar (simple month grid from attendance_persons_log) ─

function PersonAttendanceCalendar({ personId, orgId }: { personId: string; orgId: string }) {
  const [presentDays, setPresentDays] = useState<Set<string>>(new Set())
  const [loading, setLoading]         = useState(true)

  useEffect(() => {
    const now        = new Date()
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0]

    supabase
      .from('attendance_persons_log')
      .select('attendance_date')
      .eq('person_id', personId)
      .eq('org_id', orgId)
      .gte('attendance_date', monthStart)
      .lte('attendance_date', monthEnd)
      .then(({ data }) => {
        setPresentDays(new Set((data ?? []).map((r: any) => r.attendance_date)))
        setLoading(false)
      })
  }, [personId, orgId])

  const now         = new Date()
  const year        = now.getFullYear()
  const month       = now.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstDay    = new Date(year, month, 1).getDay()
  const monthLabel  = now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

  if (loading) return <div className="flex justify-center py-4"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>

  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground mb-3">{monthLabel}</p>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-muted-foreground mb-1">
        {['Su','Mo','Tu','We','Th','Fr','Sa'].map((d) => <span key={d}>{d}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (!day) return <div key={i} />
          const dateStr = `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
          const present = presentDays.has(dateStr)
          const isToday = dateStr === new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
          return (
            <div key={i} className={`aspect-square flex items-center justify-center rounded text-[11px] font-medium
              ${present ? 'bg-green-500 text-white' : isToday ? 'ring-1 ring-primary text-primary' : 'text-muted-foreground'}`}>
              {day}
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-3 mt-3 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-green-500 inline-block" />Present ({presentDays.size})</span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-muted inline-block" />Absent ({daysInMonth - presentDays.size})</span>
      </div>
    </div>
  )
}
