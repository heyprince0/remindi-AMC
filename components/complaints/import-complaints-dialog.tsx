"use client"

// Import complaints from a spreadsheet in three steps:
//   1. Upload  – .xlsx / .xls / .csv (a Google Sheets download keeps every tab)
//   2. Columns – tabs to import and what each column holds (pre-filled guesses)
//   3. Review  – counts, technician names, new customers, rows with problems
// Everything is checked before saving; an import can be undone afterwards.

import { useMemo, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { supabase } from "@/lib/supabase"
import { usePlanLimits } from "@/lib/hooks/use-plan-limits"
import {
  COMPLAINT_CHANNEL_LABELS, COMPLAINT_STATUS_LABELS, formatComplaintDate,
  type Complaint, type ComplaintRaisedByRole, type ComplaintStatus,
} from "@/lib/complaints"
import {
  IMPORT_FIELDS, buildRows, checkMapping, downloadImportTemplate, duplicateKey,
  guessMapping, matchTechnician, normalizeName, readWorkbook,
  type ColumnMapping, type ImportField, type ImportRow, type ImportStatus, type ParsedSheet, type TechnicianLite,
} from "@/lib/complaint-import"
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Undo2, Upload, XCircle } from "lucide-react"
import { toast } from "sonner"

type Step = "upload" | "map" | "review" | "done"
type CustomerLite = { id: string; name: string; phone: string | null }

const NO_TECH = "__none__"
const CHUNK = 200

interface ImportComplaintsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  orgId: string
  technicians: TechnicianLite[]
  existingComplaints: Complaint[]
  importer: { name: string; role: ComplaintRaisedByRole }
  onImported: () => void
}

function last10(phone: string | null | undefined): string {
  return (phone || "").replace(/\D/g, "").slice(-10)
}

function noonIso(key: string): string {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y, m - 1, d, 12).toISOString()
}

export function ImportComplaintsDialog({
  open,
  onOpenChange,
  orgId,
  technicians,
  existingComplaints,
  importer,
  onImported,
}: ImportComplaintsDialogProps) {
  const { maxCustomers, currentCustomerCount, refetch: refetchLimits } = usePlanLimits(orgId)
  const fileRef = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState<Step>("upload")
  const [reading, setReading] = useState(false)
  const [fileName, setFileName] = useState("")
  const [sheets, setSheets] = useState<ParsedSheet[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [mapping, setMapping] = useState<ColumnMapping>({})

  const [customers, setCustomers] = useState<CustomerLite[]>([])
  const [defaultStatus, setDefaultStatus] = useState<ImportStatus>("open")
  const [techChoice, setTechChoice] = useState<Record<string, string>>({})
  const [createCustomers, setCreateCustomers] = useState(true)

  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState("")
  const [result, setResult] = useState<{ batchId: string; inserted: number; customersCreated: number; failed: string | null } | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [undone, setUndone] = useState(false)

  const reset = () => {
    setStep("upload")
    setFileName("")
    setSheets([])
    setSelected(new Set())
    setMapping({})
    setTechChoice({})
    setDefaultStatus("open")
    setCreateCustomers(true)
    setResult(null)
    setUndone(false)
    setProgress("")
  }

  const close = (next: boolean) => {
    if (saving || undoing) return
    if (!next) {
      if (result && !undone) onImported()
      reset()
    }
    onOpenChange(next)
  }

  // ── Step 1: read the file ────────────────────────────────────────────────
  const handleFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ""
    if (!file) return
    setReading(true)
    try {
      const parsed = (await readWorkbook(file)).filter((s) => s.filledRowCount > 0)
      if (parsed.length === 0) {
        toast.error("No rows found in this file.")
        return
      }
      setFileName(file.name)
      setSheets(parsed)
      setSelected(new Set(parsed.map((s) => s.name)))
      setMapping(guessMapping(parsed, technicians))
      setStep("map")
    } catch (error) {
      console.error("Error reading complaint file:", error)
      toast.error("Could not read this file. Use .xlsx, .xls or .csv.")
    } finally {
      setReading(false)
    }
  }

  const selectedSheets = useMemo(() => sheets.filter((s) => selected.has(s.name)), [sheets, selected])

  // Columns of the selected tabs, one line per distinct column, with example values
  const columnLines = useMemo(() => {
    const lines = new Map<string, { key: string; label: string; examples: string[]; tabs: number }>()
    for (const sheet of selectedSheets) {
      for (const col of sheet.columns) {
        const line = lines.get(col.key) || {
          key: col.key,
          label: col.header ? `${col.header}` : `Column ${col.letter} (no heading)`,
          examples: [],
          tabs: 0,
        }
        line.tabs++
        for (const r of sheet.rows) {
          if (line.examples.length >= 3) break
          const v = r.cells[col.index]
          const text = v instanceof Date
            ? v.toLocaleDateString("en-IN")
            : v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim()
          if (text && !line.examples.includes(text)) line.examples.push(text.length > 40 ? `${text.slice(0, 40)}…` : text)
        }
        lines.set(col.key, line)
      }
    }
    return [...lines.values()]
  }, [selectedSheets])

  const visibleMapping = useMemo(() => {
    const m: ColumnMapping = {}
    for (const line of columnLines) m[line.key] = mapping[line.key] ?? "ignore"
    return m
  }, [columnLines, mapping])

  const mappingCheck = useMemo(() => checkMapping(visibleMapping), [visibleMapping])

  const goToReview = async () => {
    // Customers are needed to match names; load them once
    const { data, error } = await supabase.from("customers").select("id, name, phone").eq("org_id", orgId)
    if (error) {
      toast.error("Could not load your customers. Try again.")
      return
    }
    setCustomers((data as CustomerLite[]) || [])
    setStep("review")
  }

  // ── Step 3: everything the review shows ──────────────────────────────────
  const review = useMemo(() => {
    if (step !== "review" && step !== "done") return null
    const built = buildRows(selectedSheets, visibleMapping)

    const existingKeys = new Set(existingComplaints.map((c) => duplicateKey(c.customer_name, c.complaint_date, c.problem_note)))
    const seen = new Set<string>()
    const ready: ImportRow[] = []
    const duplicates: ImportRow[] = []
    for (const row of built.rows) {
      const key = duplicateKey(row.customerName, row.complaintDate, row.problem)
      if (existingKeys.has(key) || seen.has(key)) duplicates.push(row)
      else {
        seen.add(key)
        ready.push(row)
      }
    }

    // Technician names written in the sheet
    const techNames = new Map<string, { text: string; count: number; auto: string | null }>()
    for (const row of ready) {
      if (!row.technicianText) continue
      const n = normalizeName(row.technicianText)
      if (!n) continue
      const entry = techNames.get(n) || { text: row.technicianText, count: 0, auto: matchTechnician(row.technicianText, technicians) }
      entry.count++
      techNames.set(n, entry)
    }

    // Customers: by name, else by phone
    const byName = new Map(customers.map((c) => [normalizeName(c.name), c]))
    const byPhone = new Map(customers.filter((c) => last10(c.phone).length === 10).map((c) => [last10(c.phone), c]))
    const findCustomer = (row: ImportRow) =>
      byName.get(normalizeName(row.customerName)) || (row.phone && last10(row.phone).length === 10 ? byPhone.get(last10(row.phone)) : undefined)
    const newCustomers = new Map<string, { name: string; phone: string | null; count: number }>()
    for (const row of ready) {
      if (findCustomer(row)) continue
      const n = normalizeName(row.customerName)
      const entry = newCustomers.get(n) || { name: row.customerName, phone: row.phone, count: 0 }
      entry.count++
      if (!entry.phone && row.phone) entry.phone = row.phone
      newCustomers.set(n, entry)
    }

    const needsDefaultStatus = ready.some((r) => !r.status && !r.resolvedDate)
    const withNotes = ready.filter((r) => r.notes.length > 0)
    return { built, ready, duplicates, techNames, newCustomers, findCustomer, needsDefaultStatus, withNotes }
  }, [step, selectedSheets, visibleMapping, existingComplaints, technicians, customers])

  const customerSlots = maxCustomers > 0 ? Math.max(0, maxCustomers - currentCustomerCount) : Infinity

  const techFor = (text: string | null): string | null => {
    if (!text || !review) return null
    const n = normalizeName(text)
    const choice = techChoice[n]
    if (choice !== undefined) return choice === NO_TECH ? null : choice
    return review.techNames.get(n)?.auto ?? null
  }

  const statusFor = (row: ImportRow, technicianId: string | null): { status: ComplaintStatus; resolvedAt: string | null } => {
    const s: ImportStatus = row.status ?? (row.resolvedDate || row.resolvedBy ? "resolved" : defaultStatus)
    if (s === "resolved") return { status: "resolved", resolvedAt: row.resolvedDate ? noonIso(row.resolvedDate) : null }
    if (!technicianId) return { status: "not_assigned", resolvedAt: null }
    return { status: s === "in_progress" ? "in_progress" : "assigned", resolvedAt: null }
  }

  // ── Save ─────────────────────────────────────────────────────────────────
  const runImport = async () => {
    if (!review || review.ready.length === 0) return
    setSaving(true)
    const batchId = crypto.randomUUID()
    let inserted = 0
    let customersCreated = 0
    let failed: string | null = null
    try {
      // 1. New customers (within the plan limit)
      const createdIds = new Map<string, CustomerLite>()
      if (createCustomers && review.newCustomers.size > 0 && customerSlots > 0) {
        const { data: auth } = await supabase.auth.getUser()
        const toCreate = [...review.newCustomers.entries()].slice(0, customerSlots === Infinity ? undefined : customerSlots)
        for (let i = 0; i < toCreate.length; i += CHUNK) {
          setProgress(`Adding customers ${Math.min(i + CHUNK, toCreate.length)} / ${toCreate.length}…`)
          const chunk = toCreate.slice(i, i + CHUNK)
          const { data, error } = await supabase
            .from("customers")
            .insert(chunk.map(([, c]) => ({ name: c.name, phone: c.phone, org_id: orgId, user_id: auth.user?.id ?? null })))
            .select("id, name, phone")
          if (error) throw new Error(`Could not add customers: ${error.message}`)
          for (const c of (data as CustomerLite[]) || []) createdIds.set(normalizeName(c.name), c)
          customersCreated += data?.length ?? 0
        }
        refetchLimits()
      }

      // 2. Complaints
      const records = review.ready.map((row) => {
        const customer = review.findCustomer(row) || createdIds.get(normalizeName(row.customerName))
        const technicianId = techFor(row.technicianText)
        const { status, resolvedAt } = statusFor(row, technicianId)
        const remarks = [row.remarks]
        if (row.technicianText && !technicianId) remarks.push(`Handled by (from sheet): ${row.technicianText}`)
        // Resolver: the sheet's "Resolved by", else the technician who handled it
        const resolvedBy = status === "resolved"
          ? row.resolvedBy || (technicianId ? technicians.find((t) => t.id === technicianId)?.name ?? null : row.technicianText)
          : null
        if (row.resolvedBy && status !== "resolved") remarks.push(`Resolved by (from sheet): ${row.resolvedBy}`)
        return {
          org_id: orgId,
          customer_id: customer?.id ?? null,
          customer_name: customer?.name ?? row.customerName,
          customer_phone: row.phone ?? customer?.phone ?? null,
          contact_name: row.contactName,
          complaint_date: row.complaintDate,
          channel: row.channel,
          problem_note: row.problem,
          status,
          technician_id: technicianId,
          assigned_at: technicianId ? noonIso(row.complaintDate) : null,
          resolved_at: resolvedAt,
          resolved_by_name: resolvedBy,
          resolution_note: row.resolution,
          remarks: remarks.filter(Boolean).join("\n") || null,
          created_by_name: importer.name,
          created_by_role: importer.role,
          import_batch_id: batchId,
        }
      })
      for (let i = 0; i < records.length; i += CHUNK) {
        setProgress(`Importing complaints ${Math.min(i + CHUNK, records.length)} / ${records.length}…`)
        const { error } = await supabase.from("complaints").insert(records.slice(i, i + CHUNK))
        if (error) throw new Error(`Stopped after ${inserted} complaints: ${error.message}`)
        inserted += Math.min(CHUNK, records.length - i)
      }
    } catch (error) {
      console.error("Error importing complaints:", error)
      failed = error instanceof Error ? error.message : "Import failed"
    } finally {
      setSaving(false)
      setProgress("")
    }
    setResult({ batchId, inserted, customersCreated, failed })
    setStep("done")
    if (failed) toast.error("Import stopped part-way. You can undo what was saved.")
    else toast.success(`${inserted} complaints imported`)
  }

  const undoImport = async () => {
    if (!result) return
    setUndoing(true)
    try {
      const { error } = await supabase
        .from("complaints")
        .delete()
        .eq("org_id", orgId)
        .eq("import_batch_id", result.batchId)
      if (error) throw error
      setUndone(true)
      toast.success("Import undone")
      onImported()
    } catch (error) {
      console.error("Error undoing import:", error)
      toast.error("Could not undo the import")
    } finally {
      setUndoing(false)
    }
  }

  const setField = (key: string, field: ImportField) => setMapping((prev) => ({ ...prev, [key]: field }))

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Import complaints</DialogTitle>
          <DialogDescription>
            {step === "upload" && "Bring in your complaint sheet: every tab, all at once."}
            {step === "map" && `${fileName}: check which tabs to import and what each column holds.`}
            {step === "review" && "Check the details below. Nothing is saved until you press Import."}
            {step === "done" && "Import finished."}
          </DialogDescription>
        </DialogHeader>

        {/* Steps */}
        <ol className="flex flex-wrap gap-2 text-xs">
          {(["upload", "map", "review", "done"] as Step[]).map((s, i) => (
            <li
              key={s}
              className={`rounded-full px-2.5 py-1 ${step === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {i + 1}. {s === "upload" ? "Upload" : s === "map" ? "Columns" : s === "review" ? "Review" : "Done"}
            </li>
          ))}
        </ol>

        {/* ── 1. Upload ── */}
        {step === "upload" && (
          <div className="space-y-4">
            <label
              className="flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center hover:bg-muted/40"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); handleFile(e.dataTransfer.files?.[0]) }}
            >
              {reading ? <Loader2 className="size-8 animate-spin text-muted-foreground" /> : <FileSpreadsheet className="size-8 text-muted-foreground" />}
              <span className="font-medium">{reading ? "Reading file…" : "Choose or drop your complaint sheet"}</span>
              <span className="text-sm text-muted-foreground">Excel (.xlsx, .xls) or CSV</span>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="sr-only"
                disabled={reading}
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>
            <div className="space-y-1.5 rounded-lg bg-muted/50 p-4 text-sm">
              <p className="font-medium">Tips</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>From Google Sheets: <b>File → Download → Microsoft Excel (.xlsx)</b>. All monthly tabs come along and you can import them together.</li>
                <li>Your own column names are fine: the next step matches them, and you can correct any match.</li>
                <li>Blank rows between complaints are skipped. Complaints already in Remindi are skipped too, so importing the same file twice is safe.</li>
              </ul>
            </div>
            <Button variant="outline" size="sm" onClick={downloadImportTemplate}>
              <Download className="mr-2 size-4" /> Download template
            </Button>
          </div>
        )}

        {/* ── 2. Columns ── */}
        {step === "map" && (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm font-medium">Tabs to import</p>
              <div className="flex flex-wrap gap-2">
                {sheets.map((s) => (
                  <label key={s.name} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
                    <Checkbox
                      checked={selected.has(s.name)}
                      onCheckedChange={(v) =>
                        setSelected((prev) => {
                          const next = new Set(prev)
                          if (v) next.add(s.name)
                          else next.delete(s.name)
                          return next
                        })
                      }
                    />
                    {s.name}
                    <span className="text-muted-foreground">({s.filledRowCount} rows)</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">What each column holds</p>
              {/* Phones: one block per column instead of a wide table */}
              <div className="divide-y rounded-lg border sm:hidden">
                {columnLines.map((line) => (
                  <div key={line.key} className="space-y-1.5 p-3">
                    <p className="text-sm font-medium">{line.label}</p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {line.examples.length ? line.examples.join(" · ") : <i>empty</i>}
                    </p>
                    <Select value={visibleMapping[line.key]} onValueChange={(v) => setField(line.key, v as ImportField)}>
                      <SelectTrigger className="h-9 w-full" aria-label={`Import ${line.label} as`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {IMPORT_FIELDS.map((f) => (
                          <SelectItem key={f.value} value={f.value}>
                            {f.label}
                            {f.hint && <span className="ml-1 text-xs text-muted-foreground">– {f.hint}</span>}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto rounded-lg border sm:block">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Column in your sheet</th>
                      <th className="px-3 py-2 font-medium">Examples</th>
                      <th className="w-56 px-3 py-2 font-medium">Import as</th>
                    </tr>
                  </thead>
                  <tbody>
                    {columnLines.map((line) => (
                      <tr key={line.key} className="border-t align-top">
                        <td className="px-3 py-2 font-medium">{line.label}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {line.examples.length ? line.examples.join(" · ") : <i>empty</i>}
                        </td>
                        <td className="px-3 py-2">
                          <Select value={visibleMapping[line.key]} onValueChange={(v) => setField(line.key, v as ImportField)}>
                            <SelectTrigger className="h-8" aria-label={`Import ${line.label} as`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {IMPORT_FIELDS.map((f) => (
                                <SelectItem key={f.value} value={f.value}>
                                  {f.label}
                                  {f.hint && <span className="ml-1 text-xs text-muted-foreground">– {f.hint}</span>}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {mappingCheck.errors.length > 0 && (
              <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
                {mappingCheck.errors.map((e) => (
                  <p key={e} className="flex gap-2"><XCircle className="mt-0.5 size-4 shrink-0" />{e}</p>
                ))}
              </div>
            )}
            {mappingCheck.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                {mappingCheck.warnings.map((w) => (
                  <p key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{w}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── 3. Review ── */}
        {step === "review" && review && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <SummaryTile label="Ready to import" value={review.ready.length} tone="success" />
              <SummaryTile label="Already in Remindi / repeated" value={review.duplicates.length} />
              <SummaryTile label="Rows with a problem" value={review.built.skipped.length} tone={review.built.skipped.length ? "danger" : undefined} />
              <SummaryTile label="Blank rows ignored" value={review.built.blankRows} />
            </div>

            {review.needsDefaultStatus && (
              <div className="space-y-2 rounded-lg border p-3">
                <Label>Some complaints have no status in the sheet. Import them as:</Label>
                <Select value={defaultStatus} onValueChange={(v) => setDefaultStatus(v as ImportStatus)}>
                  <SelectTrigger className="w-full sm:w-80"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="open">Open (assigned if a technician is given)</SelectItem>
                    <SelectItem value="resolved">Resolved (old, already handled complaints)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {review.techNames.size > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Technician names in your sheet</p>
                <div className="divide-y rounded-lg border">
                  {[...review.techNames.entries()].map(([n, t]) => {
                    const value = techChoice[n] ?? t.auto ?? NO_TECH
                    return (
                      <div key={n} className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-sm">
                          “{t.text}” <span className="text-muted-foreground">· {t.count} complaint{t.count === 1 ? "" : "s"}</span>
                          {!t.auto && techChoice[n] === undefined && (
                            <Badge variant="outline" className="ml-2 border-amber-300 text-amber-700">No match: pick one</Badge>
                          )}
                        </span>
                        <Select value={value} onValueChange={(v) => setTechChoice((prev) => ({ ...prev, [n]: v }))}>
                          <SelectTrigger className="h-8 w-full sm:w-64"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NO_TECH}>Leave unassigned (keep name in remarks)</SelectItem>
                            {technicians.map((tech) => (
                              <SelectItem key={tech.id} value={tech.id}>{tech.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {review.newCustomers.size > 0 && (
              <div className="space-y-2 rounded-lg border p-3">
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <Checkbox checked={createCustomers} onCheckedChange={(v) => setCreateCustomers(!!v)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">
                      Add {review.newCustomers.size} new customer{review.newCustomers.size === 1 ? "" : "s"} to Remindi
                    </span>
                    <span className="block text-muted-foreground">
                      Links their complaints to the customer’s history. Unticked, complaints keep the name only.
                    </span>
                  </span>
                </label>
                <p className="text-xs text-muted-foreground">
                  {[...review.newCustomers.values()].slice(0, 12).map((c) => c.name).join(", ")}
                  {review.newCustomers.size > 12 && ` and ${review.newCustomers.size - 12} more`}
                </p>
                {createCustomers && review.newCustomers.size > customerSlots && (
                  <p className="flex gap-2 text-sm text-amber-700">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    Your plan has room for {customerSlots} more customer{customerSlots === 1 ? "" : "s"}. The rest are imported with the name only.
                  </p>
                )}
              </div>
            )}

            {(review.built.skipped.length > 0 || review.withNotes.length > 0) && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Rows to look at</p>
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3 text-sm">
                  {review.built.skipped.map((s) => (
                    <p key={`s-${s.sheet}-${s.rowNumber}`} className="flex gap-2 text-red-700 dark:text-red-300">
                      <XCircle className="mt-0.5 size-4 shrink-0" />
                      {s.sheet}, row {s.rowNumber}: {s.reason}. Not imported.
                    </p>
                  ))}
                  {review.withNotes.map((r) => (
                    <p key={`n-${r.sheet}-${r.rowNumber}`} className="flex gap-2 text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      {r.sheet}, row {r.rowNumber}: {r.notes.join("; ")}.
                    </p>
                  ))}
                </div>
              </div>
            )}

            {review.ready.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">
                  Preview {review.ready.length > 8 ? `(first 8 of ${review.ready.length})` : ""}
                </p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium">Customer</th>
                        <th className="px-3 py-2 font-medium">Contact</th>
                        <th className="px-3 py-2 font-medium">Problem</th>
                        <th className="px-3 py-2 font-medium">Source</th>
                        <th className="px-3 py-2 font-medium">Technician</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {review.ready.slice(0, 8).map((r) => {
                        const techId = techFor(r.technicianText)
                        const { status } = statusFor(r, techId)
                        return (
                          <tr key={`${r.sheet}-${r.rowNumber}`} className="border-t align-top">
                            <td className="whitespace-nowrap px-3 py-2">{formatComplaintDate(r.complaintDate)}</td>
                            <td className="px-3 py-2">{r.customerName}</td>
                            <td className="px-3 py-2">{r.contactName || "—"}</td>
                            <td className="max-w-64 px-3 py-2">{r.problem}</td>
                            <td className="px-3 py-2">{r.channel ? COMPLAINT_CHANNEL_LABELS[r.channel] : "—"}</td>
                            <td className="px-3 py-2">{techId ? technicians.find((t) => t.id === techId)?.name : r.technicianText ? <i>{r.technicianText}</i> : "—"}</td>
                            <td className="whitespace-nowrap px-3 py-2">{COMPLAINT_STATUS_LABELS[status]}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── 4. Done ── */}
        {step === "done" && result && (
          <div className="space-y-4">
            {undone ? (
              <p className="flex items-center gap-2"><Undo2 className="size-5" /> The import was undone: its complaints were removed.</p>
            ) : (
              <>
                <p className="flex items-center gap-2 text-lg font-medium">
                  {result.failed ? <AlertTriangle className="size-5 text-amber-600" /> : <CheckCircle2 className="size-5 text-emerald-600" />}
                  {result.inserted} complaint{result.inserted === 1 ? "" : "s"} imported
                </p>
                {result.customersCreated > 0 && (
                  <p className="text-sm text-muted-foreground">{result.customersCreated} new customer{result.customersCreated === 1 ? "" : "s"} added.</p>
                )}
                {result.failed && <p className="text-sm text-red-700">{result.failed}</p>}
                {result.inserted > 0 && (
                  <div className="rounded-lg bg-muted/50 p-3 text-sm">
                    Something looks wrong? <b>Undo</b> removes every complaint from this import (new customers stay).
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          {saving && <span className="mr-auto self-center text-sm text-muted-foreground">{progress}</span>}
          {step === "map" && (
            <>
              <Button variant="outline" onClick={reset}>Choose another file</Button>
              <Button onClick={goToReview} disabled={selected.size === 0 || mappingCheck.errors.length > 0}>
                Next: review
              </Button>
            </>
          )}
          {step === "review" && review && (
            <>
              <Button variant="outline" onClick={() => setStep("map")} disabled={saving}>Back</Button>
              <Button onClick={runImport} disabled={saving || review.ready.length === 0}>
                {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}
                Import {review.ready.length} complaint{review.ready.length === 1 ? "" : "s"}
              </Button>
            </>
          )}
          {step === "done" && result && (
            <>
              {result.inserted > 0 && !undone && (
                <Button variant="outline" onClick={undoImport} disabled={undoing}>
                  {undoing ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Undo2 className="mr-2 size-4" />}
                  Undo this import
                </Button>
              )}
              <Button onClick={() => close(false)} disabled={undoing}>Close</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SummaryTile({ label, value, tone }: { label: string; value: number; tone?: "success" | "danger" }) {
  const color = tone === "success" ? "text-emerald-600" : tone === "danger" ? "text-red-600" : "text-foreground"
  return (
    <div className="rounded-lg border p-3">
      <div className={`text-2xl font-bold tabular-nums ${value > 0 ? color : "text-muted-foreground"}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

