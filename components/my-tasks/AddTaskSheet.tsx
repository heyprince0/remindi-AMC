'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Slider } from '@/components/ui/slider'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { toast } from 'sonner'
import { Check, Loader2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Frequency, Priority, Task } from './task-utils'

// ─── Constants ────────────────────────────────────────────────────────────────

const ICONS = [
  '✅','🎯','📚','💪','💧','🧘','🏃','✍️',
  '🧹','🌱','🎨','💼','🧠','🍎','🌙','☀️',
  '🎵','🛠️','🚴','📝','📞','⭐','🏠','🚀',
]

const COLOR_OPTIONS: { hex: string; label: string }[] = [
  { hex: '#4f46e5', label: 'Indigo'   },
  { hex: '#10b981', label: 'Emerald'  },
  { hex: '#f59e0b', label: 'Amber'    },
  { hex: '#f43f5e', label: 'Rose'     },
  { hex: '#0ea5e9', label: 'Sky'      },
  { hex: '#8b5cf6', label: 'Violet'   },
  { hex: '#f97316', label: 'Orange'   },
  { hex: '#14b8a6', label: 'Teal'     },
]

const WEEKDAYS: { label: string; short: string }[] = [
  { label: 'Sunday',    short: 'Sun' },
  { label: 'Monday',    short: 'Mon' },
  { label: 'Tuesday',   short: 'Tue' },
  { label: 'Wednesday', short: 'Wed' },
  { label: 'Thursday',  short: 'Thu' },
  { label: 'Friday',    short: 'Fri' },
  { label: 'Saturday',  short: 'Sat' },
]

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'daily',    label: 'Daily'    },
  { value: 'weekly',   label: 'Weekly'   },
  { value: 'monthly',  label: 'Monthly'  },
  { value: 'one_time', label: 'One-time' },
]

const PRIORITIES: { value: Priority; dot: string; label: string }[] = [
  { value: 'low',    dot: 'bg-emerald-500', label: 'Low'    },
  { value: 'medium', dot: 'bg-amber-500',   label: 'Medium' },
  { value: 'high',   dot: 'bg-rose-500',    label: 'High'   },
]

const XP_OPTIONS = [5, 10, 20, 50]

const STREAK_MILESTONES = [
  { days: 7,  label: '1 week'    },
  { days: 30, label: '1 month'   },
  { days: 90, label: '1 quarter' },
]

// ─── Types ─────────────────────────────────────────────────────────────────────

type FormData = {
  title:            string
  description:      string
  frequency:        Frequency
  week_day:         number
  month_day:        number
  priority:         Priority
  icon:             string
  color:            string
  target_streak:    number
  xp_per_completion: number
}

const INITIAL_FORM: FormData = {
  title:             '',
  description:       '',
  frequency:         'daily',
  week_day:          1,
  month_day:         1,
  priority:          'medium',
  icon:              '✅',
  color:             COLOR_OPTIONS[0].hex,
  target_streak:     7,
  xp_per_completion: 10,
}

// ─── Props ─────────────────────────────────────────────────────────────────────

interface AddTaskSheetProps {
  open:          boolean
  onOpenChange:  (open: boolean) => void
  task?:         Task | null
  userId:        string
  orgId:         string
  onSaved:       () => void
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function taskToForm(task: Task): FormData {
  return {
    title:             task.title,
    description:       task.description ?? '',
    frequency:         task.frequency,
    week_day:          task.week_day  ?? 1,
    month_day:         task.month_day ?? 1,
    priority:          task.priority,
    icon:              task.icon,
    color:             task.color,
    target_streak:     task.target_streak,
    xp_per_completion: task.xp_per_completion,
  }
}

function isDirty(a: FormData, b: FormData): boolean {
  return (Object.keys(a) as (keyof FormData)[]).some(k => a[k] !== b[k])
}

function streakMilestoneLabel(days: number): string {
  const hit = STREAK_MILESTONES.find(m => m.days === days)
  return hit ? `${days} days (${hit.label})` : `${days} days`
}

// ─── Section wrapper ──────────────────────────────────────────────────────────

function Section({
  title,
  hint,
  children,
}: {
  title:    string
  hint?:    string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

// ─── Field wrapper (label + error) ───────────────────────────────────────────

function Field({
  id,
  label,
  optional,
  error,
  counter,
  children,
}: {
  id:        string
  label:     string
  optional?: boolean
  error?:    string
  counter?:  string
  children:  React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className="text-sm font-medium text-foreground"
        >
          {label}
          {optional && (
            <span className="ml-1.5 font-normal text-muted-foreground">
              (optional)
            </span>
          )}
        </label>
        {counter && (
          <span className={`text-xs tabular-nums ${
            error ? 'text-destructive' : 'text-muted-foreground'
          }`}>
            {counter}
          </span>
        )}
      </div>

      {children}

      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="flex items-center gap-1 text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  )
}

// ─── Component ─────────────────────────────────────────────────────────────────

export function AddTaskSheet({
  open,
  onOpenChange,
  task,
  userId,
  orgId,
  onSaved,
}: AddTaskSheetProps) {
  const [form,          setForm]          = useState<FormData>(INITIAL_FORM)
  const [baseline,      setBaseline]      = useState<FormData>(INITIAL_FORM)
  const [saving,        setSaving]        = useState(false)
  const [serverError,   setServerError]   = useState<string | null>(null)
  const [titleError,    setTitleError]    = useState<string | null>(null)
  const [discardOpen,   setDiscardOpen]   = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  const isEditing = !!task

  // Reset form when sheet opens
  useEffect(() => {
    if (!open) return
    const next = task ? taskToForm(task) : INITIAL_FORM
    setForm(next)
    setBaseline(next)
    setTitleError(null)
    setServerError(null)
    // Focus the title field after the sheet animation settles
    setTimeout(() => titleRef.current?.focus(), 120)
  }, [open, task])

  // ── Field helpers ───────────────────────────────────────────────────────────

  function update<K extends keyof FormData>(key: K, value: FormData[K]) {
    setForm(prev => ({ ...prev, [key]: value }))
    if (key === 'title' && titleError && (value as string).trim()) {
      setTitleError(null)
    }
  }

  function validateTitle(): boolean {
    if (!form.title.trim()) {
      setTitleError('Enter a title for this task.')
      titleRef.current?.focus()
      return false
    }
    setTitleError(null)
    return true
  }

  // ── Close / dirty guard ────────────────────────────────────────────────────

  function handleOpenChange(next: boolean) {
    if (!next && isDirty(form, baseline) && !saving) {
      setDiscardOpen(true)
      return
    }
    onOpenChange(next)
  }

  function confirmDiscard() {
    setDiscardOpen(false)
    onOpenChange(false)
  }

  // ── Save ───────────────────────────────────────────────────────────────────

  async function save() {
    if (!validateTitle()) return
    setSaving(true)
    setServerError(null)

    const payload = {
      ...form,
      title:       form.title.trim(),
      description: form.description.trim() || null,
      week_day:    form.frequency === 'weekly'  ? form.week_day  : null,
      month_day:   form.frequency === 'monthly' ? form.month_day : null,
      updated_at:  new Date().toISOString(),
    }

    try {
      const result = isEditing
        ? await supabase.from('my_tasks').update(payload).eq('id', task!.id).eq('user_id', userId)
        : await supabase.from('my_tasks').insert({ ...payload, user_id: userId, org_id: orgId })

      if (result.error) throw result.error

      toast.success(isEditing ? 'Task updated' : 'Task created')
      onOpenChange(false)
      onSaved()
    } catch {
      setServerError('Could not save this task. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <>
      {/* ── Discard confirmation ─────────────────────────────────────────── */}
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes. Closing now will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDiscard}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Sheet ────────────────────────────────────────────────────────── */}
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
          // Prevent accidental close on outside click when form is dirty
          onInteractOutside={e => {
            if (isDirty(form, baseline)) e.preventDefault()
          }}
        >
          {/* ── Header ────────────────────────────────────────────────── */}
          <SheetHeader className="border-b px-6 py-5">
            <div className="flex items-center gap-3">
              {/* Live icon + color preview */}
              <div
                className="flex size-10 shrink-0 items-center justify-center rounded-lg text-xl"
                style={{ backgroundColor: form.color + '22', borderColor: form.color + '55', border: '1.5px solid' }}
              >
                {form.icon}
              </div>
              <div>
                <SheetTitle className="text-base font-semibold">
                  {isEditing ? 'Edit task' : 'New task'}
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-xs">
                  {isEditing
                    ? 'Update your task settings.'
                    : 'Build a routine, one small win at a time.'}
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>

          {/* ── Scrollable body ───────────────────────────────────────── */}
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <div className="flex flex-col gap-7">

              {/* ── Server error (stays in sheet, not just toast) ──── */}
              {serverError && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                >
                  {serverError}
                </div>
              )}

              {/* ───────────────────────────────────────────────────── */}
              {/* SECTION 1 — Basics                                    */}
              {/* ───────────────────────────────────────────────────── */}
              <Section title="Basics">
                <Field
                  id="task-title"
                  label="Title"
                  error={titleError ?? undefined}
                  counter={`${form.title.length}/60`}
                >
                  <Input
                    id="task-title"
                    ref={titleRef}
                    maxLength={60}
                    value={form.title}
                    onChange={e => update('title', e.target.value)}
                    onBlur={validateTitle}
                    aria-required="true"
                    aria-invalid={!!titleError}
                    aria-describedby={titleError ? 'task-title-error' : undefined}
                    placeholder="e.g. Daily report update"
                    className={titleError ? 'border-destructive focus-visible:ring-destructive' : ''}
                  />
                </Field>

                <Field id="task-description" label="Description" optional>
                  <Textarea
                    id="task-description"
                    rows={3}
                    value={form.description}
                    onChange={e => update('description', e.target.value)}
                    placeholder="Add context — what does done look like?"
                    className="resize-none"
                  />
                </Field>
              </Section>

              <Separator />

              {/* ───────────────────────────────────────────────────── */}
              {/* SECTION 2 — Schedule                                  */}
              {/* ───────────────────────────────────────────────────── */}
              <Section
                title="Schedule"
                hint="How often should this task repeat?"
              >
                {/* Frequency segmented control */}
                <div
                  role="radiogroup"
                  aria-label="Frequency"
                  className="grid grid-cols-4 gap-1 rounded-lg border bg-muted p-1"
                >
                  {FREQUENCIES.map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={form.frequency === value}
                      onClick={() => update('frequency', value)}
                      className={[
                        'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                        form.frequency === value
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      ].join(' ')}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Weekly — day picker */}
                {form.frequency === 'weekly' && (
                  <Field id="task-weekday" label="Repeat on">
                    <div
                      role="radiogroup"
                      aria-label="Day of week"
                      className="flex gap-1.5"
                    >
                      {WEEKDAYS.map(({ label, short }, i) => (
                        <button
                          key={short}
                          type="button"
                          role="radio"
                          aria-label={label}
                          aria-checked={form.week_day === i}
                          onClick={() => update('week_day', i)}
                          className={[
                            'flex h-9 flex-1 items-center justify-center rounded-md border text-xs font-medium transition-colors',
                            form.week_day === i
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground',
                          ].join(' ')}
                        >
                          {short}
                        </button>
                      ))}
                    </div>
                  </Field>
                )}

                {/* Monthly — day of month */}
                {form.frequency === 'monthly' && (
                  <Field id="task-monthday" label="Day of month">
                    <Select
                      value={String(form.month_day)}
                      onValueChange={v => update('month_day', Number(v))}
                    >
                      <SelectTrigger id="task-monthday">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Array.from({ length: 31 }, (_, i) => (
                          <SelectItem key={i + 1} value={String(i + 1)}>
                            {i + 1}{i === 0 ? 'st' : i === 1 ? 'nd' : i === 2 ? 'rd' : 'th'} of every month
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              </Section>

              <Separator />

              {/* ───────────────────────────────────────────────────── */}
              {/* SECTION 3 — Appearance                                */}
              {/* ───────────────────────────────────────────────────── */}
              <Section
                title="Appearance"
                hint="Pick an icon and color to identify this task at a glance."
              >
                {/* Icon picker */}
                <Field id="task-icon" label="Icon">
                  <div
                    role="radiogroup"
                    aria-label="Task icon"
                    className="grid grid-cols-8 gap-1.5"
                  >
                    {ICONS.map(icon => (
                      <button
                        key={icon}
                        type="button"
                        role="radio"
                        aria-label={`Icon ${icon}`}
                        aria-checked={form.icon === icon}
                        onClick={() => update('icon', icon)}
                        className={[
                          'flex h-10 items-center justify-center rounded-lg border text-lg transition-all',
                          form.icon === icon
                            ? 'border-transparent ring-2 ring-primary ring-offset-1 ring-offset-background'
                            : 'border-border hover:border-primary/50',
                        ].join(' ')}
                      >
                        {icon}
                      </button>
                    ))}
                  </div>
                </Field>

                {/* Color picker */}
                <Field id="task-color" label="Color">
                  <div
                    role="radiogroup"
                    aria-label="Task color"
                    className="flex gap-2"
                  >
                    {COLOR_OPTIONS.map(({ hex, label }) => (
                      <button
                        key={hex}
                        type="button"
                        role="radio"
                        aria-label={label}
                        aria-checked={form.color === hex}
                        onClick={() => update('color', hex)}
                        style={{ backgroundColor: hex }}
                        className="relative size-9 rounded-full transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                      >
                        {form.color === hex && (
                          <Check
                            className="absolute inset-0 m-auto text-white"
                            size={14}
                            strokeWidth={3}
                          />
                        )}
                        <span className="sr-only">{label}</span>
                      </button>
                    ))}
                  </div>
                </Field>

                {/* Priority */}
                <Field id="task-priority" label="Priority">
                  <div
                    role="radiogroup"
                    aria-label="Priority"
                    className="grid grid-cols-3 gap-2"
                  >
                    {PRIORITIES.map(({ value, dot, label }) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={form.priority === value}
                        onClick={() => update('priority', value)}
                        className={[
                          'flex items-center justify-center gap-2 rounded-lg border py-2.5 text-sm font-medium transition-colors',
                          form.priority === value
                            ? 'border-transparent bg-foreground text-background'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                        ].join(' ')}
                      >
                        <span className={`size-2 rounded-full ${dot}`} />
                        {label}
                      </button>
                    ))}
                  </div>
                </Field>
              </Section>

              <Separator />

              {/* ───────────────────────────────────────────────────── */}
              {/* SECTION 4 — Gamification                              */}
              {/* ───────────────────────────────────────────────────── */}
              <Section
                title="Goals & rewards"
                hint="Set a streak target and XP reward to stay motivated."
              >
                {/* Streak slider */}
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="task-streak"
                      className="text-sm font-medium text-foreground"
                    >
                      Streak goal
                    </label>
                    <span className="rounded-md bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground">
                      {streakMilestoneLabel(form.target_streak)}
                    </span>
                  </div>
                  <Slider
                    id="task-streak"
                    min={3}
                    max={90}
                    step={1}
                    value={[form.target_streak]}
                    onValueChange={v => update('target_streak', v[0])}
                    aria-label="Streak goal in days"
                  />
                  {/* Milestone markers */}
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>3 days</span>
                    <span>1 week</span>
                    <span>1 month</span>
                    <span>90 days</span>
                  </div>
                </div>

                {/* XP per completion */}
                <Field id="task-xp" label="XP per completion">
                  <div
                    role="radiogroup"
                    aria-label="XP per completion"
                    className="grid grid-cols-4 gap-2"
                  >
                    {XP_OPTIONS.map(xp => (
                      <button
                        key={xp}
                        type="button"
                        role="radio"
                        aria-checked={form.xp_per_completion === xp}
                        onClick={() => update('xp_per_completion', xp)}
                        className={[
                          'flex flex-col items-center gap-0.5 rounded-lg border py-2.5 text-sm font-semibold transition-colors',
                          form.xp_per_completion === xp
                            ? 'border-transparent bg-foreground text-background'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                        ].join(' ')}
                      >
                        {xp}
                        <span className="text-[10px] font-normal opacity-70">XP</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Higher XP for harder habits — you earn this every time you mark it done.
                  </p>
                </Field>
              </Section>

            </div>
          </div>

          {/* ── Sticky footer action bar ──────────────────────────────── */}
          <div className="border-t bg-background px-6 py-4">
            <div className="flex gap-3">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                disabled={saving}
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="flex-1"
                disabled={saving}
                onClick={save}
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  isEditing ? 'Save changes' : 'Create task'
                )}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
