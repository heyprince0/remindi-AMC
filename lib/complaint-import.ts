// Spreadsheet import / export for complaints.
//
// Import works on any reasonable complaint sheet (Excel, Google Sheets
// download, CSV), including the monthly "Complaint and Followup" sheets:
//   1. every tab is read; the header row is found even below title rows
//   2. each column is matched to a complaint field by its header text, and
//      when the header is unknown or missing, by what its values look like
//   3. rows are cleaned (blank spacer rows skipped, dates in any common
//      format, phones, WhatsApp/Call/Mail, status words, technician names)
// The page shows the matches and every problem before anything is saved.

import * as XLSX from 'xlsx'
import {
  COMPLAINT_CHANNEL_LABELS, COMPLAINT_STATUS_LABELS, complaintDisplayStatus, toLocalDateKey,
  type Complaint, type ComplaintChannel,
} from '@/lib/complaints'

// ── Fields a column can be matched to ───────────────────────────────────────

export type ImportField =
  | 'ignore'
  | 'date'
  | 'customer'
  | 'contact'
  | 'phone'
  | 'problem'
  | 'channel'
  | 'technician'
  | 'status'
  | 'resolved_date'
  | 'resolved_by'
  | 'resolution'
  | 'remarks'

export const IMPORT_FIELDS: { value: ImportField; label: string; hint: string }[] = [
  { value: 'date', label: 'Complaint date', hint: 'Day the customer complained' },
  { value: 'customer', label: 'Customer / Site', hint: 'Company, site or plant name' },
  { value: 'contact', label: 'Contact person', hint: 'Who reported it, e.g. HR, Rahul' },
  { value: 'phone', label: 'Phone', hint: 'Contact number' },
  { value: 'problem', label: 'Problem', hint: 'What is wrong' },
  { value: 'channel', label: 'Source', hint: 'WhatsApp, Call, Mail…' },
  { value: 'technician', label: 'Technician', hint: 'Who handles it' },
  { value: 'status', label: 'Status', hint: 'Done, pending, closed…' },
  { value: 'resolved_date', label: 'Resolved date', hint: 'Day it was fixed / closed' },
  { value: 'resolved_by', label: 'Resolved by', hint: 'Who fixed / closed it' },
  { value: 'resolution', label: 'Resolution', hint: 'What was done' },
  { value: 'remarks', label: 'Remarks', hint: 'Kept as follow-up notes' },
  { value: 'ignore', label: 'Don’t import', hint: '' },
]

export const IMPORT_FIELD_LABEL = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.value, f.label])) as Record<ImportField, string>

/** Fields that may be matched by more than one column. */
const MULTI_FIELDS = new Set<ImportField>(['ignore', 'remarks'])

// Header words, compared after normalizeHeader(). Longer phrases win.
const HEADER_SYNONYMS: Record<Exclude<ImportField, 'ignore'> | 'ignore', string[]> = {
  ignore: ['sr', 'sr no', 'srno', 's no', 'sno', 'serial', 'serial no', 'sl no', 'no', 'index', 'id', 'added by', 'entered by', 'month'],
  date: ['date', 'complaint date', 'complain date', 'date of complaint', 'call date', 'received date', 'received on', 'reported date', 'reported on', 'register date', 'registered on', 'dt', 'day', 'logged date', 'created date'],
  customer: ['customer', 'customer name', 'customer site', 'company', 'company name', 'site', 'site name', 'client', 'client name', 'party', 'party name', 'plant', 'plant name', 'project', 'project name', 'organisation', 'organization', 'firm', 'society', 'building', 'account', 'location', 'unit'],
  contact: ['name', 'contact', 'contact person', 'contact name', 'person', 'caller', 'caller name', 'complainant', 'complaint by', 'complained by', 'raised by', 'reported by', 'concern person', 'concerned person', 'person name'],
  phone: ['phone', 'phone no', 'phone number', 'mobile', 'mobile no', 'mobile number', 'mob', 'mob no', 'contact no', 'contact number', 'number', 'whatsapp no', 'whatsapp number', 'cell', 'tel', 'telephone'],
  problem: ['problem', 'problems', 'complaint', 'complaints', 'complaint details', 'complaint detail', 'issue', 'issues', 'description', 'details', 'fault', 'problem description', 'nature of complaint', 'complaint description', 'problem details', 'query', 'requirement'],
  channel: ['source', 'mode', 'via', 'channel', 'medium', 'received via', 'received through', 'complaint mode', 'mode of complaint', 'through', 'platform', 'complaint source'],
  technician: ['technician', 'technician name', 'assigned', 'assign', 'assigned to', 'assign to', 'engineer', 'service engineer', 'attended by', 'handled by', 'tech', 'executive', 'responsible', 'responsible person', 'allotted to', 'alloted to', 'given to', 'follow up by', 'followup by', 'follow up person', 'action by'],
  status: ['status', 'complaint status', 'current status', 'state', 'work status', 'closed'],
  resolved_date: ['closed date', 'close date', 'closing date', 'resolved date', 'resolve date', 'resolved on', 'completion date', 'completed date', 'completed on', 'attended date', 'attend date', 'solved date', 'done date', 'close on', 'closed on', 'visit date', 'attended on'],
  resolved_by: ['resolved by', 'resolve by', 'closed by', 'close by', 'done by', 'completed by', 'complete by', 'solved by', 'fixed by', 'rectified by', 'resolved person', 'closed person'],
  resolution: ['action taken', 'resolution', 'solution', 'work done', 'action', 'rectification', 'what done', 'repair done', 'corrective action'],
  remarks: ['remark', 'remarks', 'follow up', 'followup', 'follow up remark', 'follow up remarks', 'follow up date', 'followup date', 'comments', 'comment', 'note', 'notes', 'feedback', 'reason', 'pending reason'],
}

export function normalizeHeader(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[’'`.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Field and confidence for a header text, or null when the header says nothing we know. */
function matchHeader(header: string): { field: ImportField; score: number } | null {
  const h = normalizeHeader(header)
  if (!h) return null
  let best: { field: ImportField; score: number } | null = null
  for (const [field, words] of Object.entries(HEADER_SYNONYMS) as [ImportField, string[]][]) {
    for (const w of words) {
      let score = 0
      if (h === w) score = 100 + w.length
      else if (w.length >= 4 && (` ${h} `).includes(` ${w} `)) score = 50 + w.length
      if (score > (best?.score ?? 0)) best = { field, score }
    }
  }
  return best
}

// ── Reading the workbook ────────────────────────────────────────────────────

export type Cell = string | number | boolean | Date | null

export type SheetColumn = {
  /** Mapping key shared by sheets with the same header (or the column letter when there is none). */
  key: string
  header: string
  letter: string
  index: number
}

export type ParsedSheet = {
  name: string
  /** 1-based sheet row number of the header, or null when the sheet has no header row. */
  headerRow: number | null
  columns: SheetColumn[]
  /** Data rows below the header, with their 1-based sheet row numbers. */
  rows: { rowNumber: number; cells: Cell[] }[]
  /** Non-empty data rows (blank spacer rows not counted). */
  filledRowCount: number
}

function cellText(v: Cell): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return toLocalDateKey(v)
  return String(v).replace(/\s+/g, ' ').trim()
}

export async function readWorkbook(file: File): Promise<ParsedSheet[]> {
  const buffer = await file.arrayBuffer()
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true })
  const sheets: ParsedSheet[] = []

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws || !ws['!ref']) continue
    const range = XLSX.utils.decode_range(ws['!ref'])
    const grid = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true })
    if (grid.length === 0) continue

    // Header row: among the first 25 rows, the one whose cells best match known headers
    let headerIdx = -1
    let bestScore = 0
    for (let i = 0; i < Math.min(grid.length, 25); i++) {
      const row = grid[i] || []
      let matches = 0
      for (const c of row) {
        if (typeof c === 'string' && c.trim().length <= 40 && matchHeader(c)) matches++
      }
      if (matches >= 2 && matches > bestScore) {
        bestScore = matches
        headerIdx = i
      }
    }

    const width = Math.max(...grid.map((r) => (r ? r.length : 0)), 0)
    const headerCells = headerIdx >= 0 ? grid[headerIdx] || [] : []
    const columns: SheetColumn[] = []
    for (let c = 0; c < width; c++) {
      const letter = XLSX.utils.encode_col(range.s.c + c)
      const header = cellText(headerCells[c] ?? null)
      const norm = normalizeHeader(header)
      columns.push({ key: norm ? `h:${norm}` : `col:${letter}`, header, letter, index: c })
    }

    const rows = grid.slice(headerIdx + 1).map((cells, i) => ({
      rowNumber: range.s.r + headerIdx + 2 + i,
      cells: cells || [],
    }))
    const filledRowCount = rows.filter((r) => r.cells.some((c) => cellText(c) !== '')).length

    // Drop columns that are empty both in the header and in every row
    const usedColumns = columns.filter((col) => col.header || rows.some((r) => cellText(r.cells[col.index] ?? null) !== ''))

    sheets.push({
      name,
      headerRow: headerIdx >= 0 ? range.s.r + headerIdx + 1 : null,
      columns: usedColumns,
      rows,
      filledRowCount,
    })
  }
  return sheets
}

// ── Value parsing ───────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const date = new Date(y, m - 1, d)
  if (date.getMonth() !== m - 1) return null // 31/02 etc.
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * YYYY-MM-DD from a cell, or null. Text dates are read day-first (Indian
 * style) unless the file is known to be month-first.
 */
export function parseDateCell(v: Cell, monthFirst = false): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null
    // Excel dates can come back a few seconds before local midnight
    return toLocalDateKey(new Date(v.getTime() + 12 * 3600 * 1000))
  }
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null // not an Excel date serial
    const p = XLSX.SSF.parse_date_code(v)
    return p ? ymd(p.y, p.m, p.d) : null
  }
  const s = String(v).trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1')
  let m = s.match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})\b/)
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), y = Number(m[3])
    if (monthFirst && a <= 12) return ymd(y, a, b)
    if (b > 12 && a <= 12) return ymd(y, a, b) // clearly month-first
    return ymd(y, b, a)
  }
  m = s.match(/^(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\b/)
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]))
  m = s.match(/^(\d{1,2})[\s\-\/.,]*([a-z]{3,9})[\s\-\/.,]*(\d{2,4})\b/)
  if (m && MONTHS[m[2].slice(0, 3)]) return ymd(Number(m[3]), MONTHS[m[2].slice(0, 3)], Number(m[1]))
  m = s.match(/^([a-z]{3,9})[\s\-\/.,]*(\d{1,2})[\s\-\/.,]+(\d{2,4})\b/)
  if (m && MONTHS[m[1].slice(0, 3)]) return ymd(Number(m[3]), MONTHS[m[1].slice(0, 3)], Number(m[2]))
  return null
}

/** True when text dates in these cells are written month-first (e.g. 12/25/2026). */
function detectMonthFirst(cells: Cell[]): boolean {
  let dayFirst = 0, monthFirst = 0
  for (const v of cells) {
    if (typeof v !== 'string') continue
    const m = v.trim().match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*\d{2,4}/)
    if (!m) continue
    if (Number(m[1]) > 12) dayFirst++
    else if (Number(m[2]) > 12) monthFirst++
  }
  return monthFirst > dayFirst
}

/** First phone number in a cell, digits only (keeps a leading +). */
export function parsePhone(v: Cell): string | null {
  const s = cellText(v)
  if (!s) return null
  const first = s.split(/[\/,;|&]|\bor\b/i)[0]
  const plus = first.trim().startsWith('+')
  const digits = first.replace(/\D/g, '')
  if (digits.length < 6) return null
  return (plus ? '+' : '') + digits
}

function looksLikePhone(v: Cell): boolean {
  const d = cellText(v).split(/[\/,;]/)[0].replace(/\D/g, '')
  return d.length >= 10 && d.length <= 13
}

export function parseChannel(v: Cell): ComplaintChannel | null {
  const s = normalizeHeader(cellText(v)).replace(/\s+/g, '')
  if (!s) return null
  if (/^(wa|w a|wp|wtsp)$/.test(s) || /wh?ats?h?app?|watsap|whatap|whtsapp/.test(s)) return 'whatsapp'
  if (/^(call|calls|phone|phonecall|telephonic|tel|mobile|oncall|calling|cal)$/.test(s) || s.includes('call')) return 'call'
  if (/mail|gmail/.test(s)) return 'mail'
  if (/person|direct|walkin|visit|personally|office|site|verbal|meeting/.test(s)) return 'in_person'
  return 'other'
}

const CHANNEL_WORDS = /whats|watsap|^wa$|call|phone|mail|visit|direct|person/i

export type ImportStatus = 'open' | 'in_progress' | 'resolved'

export function parseStatus(v: Cell): ImportStatus | null {
  const s = normalizeHeader(cellText(v))
  if (!s) return null
  if (/^(not|no|un)\b|pending|open|new|waiting|not done|incomplete|hold/.test(s)) return 'open'
  if (/progress|working|wip|ongoing|started|under|processing|attending|in process/.test(s)) return 'in_progress'
  if (/done|close|resolv|complet|solv|ok|fixed|finish|yes|attended|repaired|working fine|^y$/.test(s)) return 'resolved'
  return null
}

const HONORIFICS = new Set(['sir', 'mam', 'maam', 'madam', 'ji', 'bhai', 'saheb', 'sahab', 'mr', 'mrs', 'ms', 'dr', 'tai', 'dada', 'anna', 'bhau', 'seth'])

/** Name reduced for matching: lower case, no honorifics ("Rahul sir" → "rahul"). */
export function normalizeName(text: string): string {
  return normalizeHeader(text)
    .split(' ')
    .filter((w) => w && !HONORIFICS.has(w))
    .join(' ')
}

export type TechnicianLite = { id: string; name: string }

/** Technician id for a name written in the sheet, or null when none or more than one fits. */
export function matchTechnician(text: string, technicians: TechnicianLite[]): string | null {
  const n = normalizeName(text)
  if (!n) return null
  const exact = technicians.filter((t) => normalizeName(t.name) === n)
  if (exact.length === 1) return exact[0].id
  const first = n.split(' ')[0]
  const partial = technicians.filter((t) => {
    const tn = normalizeName(t.name)
    return tn.split(' ')[0] === first || tn.includes(n) || n.includes(tn)
  })
  return partial.length === 1 ? partial[0].id : null
}

// ── Column matching ─────────────────────────────────────────────────────────

export type ColumnMapping = Record<string, ImportField>

/**
 * Best guess for every column of the selected sheets: by header text first,
 * then by the values in the column.
 */
export function guessMapping(sheets: ParsedSheet[], technicians: TechnicianLite[]): ColumnMapping {
  // Every distinct column key with its values from all sheets
  const columns = new Map<string, { header: string; values: Cell[] }>()
  for (const sheet of sheets) {
    for (const col of sheet.columns) {
      const entry = columns.get(col.key) || { header: col.header, values: [] }
      for (const r of sheet.rows) {
        const v = r.cells[col.index] ?? null
        if (cellText(v) !== '' && entry.values.length < 200) entry.values.push(v)
      }
      columns.set(col.key, entry)
    }
  }

  const mapping: ColumnMapping = {}
  const scored: { key: string; field: ImportField; score: number }[] = []

  // 1. Header words
  for (const [key, col] of columns) {
    const m = col.header ? matchHeader(col.header) : null
    if (m) scored.push({ key, field: m.field, score: m.score })
  }
  // Keep the best column per single-use field. Between two customer-like
  // columns, the company/site one is the customer and a "name" one the contact.
  const orgWord = (header: string) => /\b(company|site|plant|client|project|society|building|firm|party|organi[sz]ation|unit|account)\b/.test(normalizeHeader(header))
  scored.sort((a, b) => {
    if (a.field === 'customer' && b.field === 'customer') {
      const ao = orgWord(columns.get(a.key)!.header), bo = orgWord(columns.get(b.key)!.header)
      if (ao !== bo) return ao ? -1 : 1
    }
    return b.score - a.score
  })
  const taken = new Set<ImportField>()
  for (const s of scored) {
    if (!MULTI_FIELDS.has(s.field) && taken.has(s.field)) {
      const personLike = /\b(name|customer|person)\b/.test(normalizeHeader(columns.get(s.key)!.header))
      if (s.field === 'customer' && personLike && !taken.has('contact')) {
        mapping[s.key] = 'contact'
        taken.add('contact')
      } else {
        mapping[s.key] = 'remarks' // keep the data as notes rather than lose it
      }
      continue
    }
    mapping[s.key] = s.field
    taken.add(s.field)
  }

  // 2. Columns the header did not explain: look at the values
  const share = (values: Cell[], test: (v: Cell) => boolean) =>
    values.length === 0 ? 0 : values.filter(test).length / values.length

  const unmatched = [...columns.entries()].filter(([key]) => !mapping[key])
  const textStats: { key: string; avgLen: number; distinct: number }[] = []

  for (const [key, col] of unmatched) {
    const values = col.values
    if (values.length === 0) { mapping[key] = 'ignore'; continue }
    const isSerial = share(values, (v) => /^\d{1,4}$/.test(cellText(v))) > 0.9 &&
      values.every((v, i) => i === 0 || Number(cellText(v)) >= Number(cellText(values[i - 1])))

    const guesses: [ImportField, number][] = [
      ['phone', share(values, looksLikePhone)],
      ['date', share(values, (v) => !!parseDateCell(v) && !/^\d{1,5}$/.test(cellText(v)))],
      ['channel', share(values, (v) => CHANNEL_WORDS.test(cellText(v)) && cellText(v).length <= 20)],
      ['status', share(values, (v) => !!parseStatus(v) && cellText(v).length <= 20)],
      ['technician', technicians.length ? share(values, (v) => !!matchTechnician(cellText(v), technicians)) : 0],
    ]
    guesses.sort((a, b) => b[1] - a[1])
    const [field, ratio] = guesses[0]

    if (isSerial) { mapping[key] = 'ignore'; continue }
    if (ratio >= 0.6) {
      if (!taken.has(field)) {
        mapping[key] = field
        taken.add(field)
      } else {
        mapping[key] = 'remarks'
      }
      continue
    }
    const lens = values.map((v) => cellText(v).length)
    textStats.push({ key, avgLen: lens.reduce((a, b) => a + b, 0) / lens.length, distinct: new Set(values.map(cellText)).size })
  }

  // 3. Free text columns: the longest is the problem, short names are customer / contact
  textStats.sort((a, b) => b.avgLen - a.avgLen)
  for (const t of textStats) {
    if (!taken.has('problem') && t.avgLen >= 8) { mapping[t.key] = 'problem'; taken.add('problem'); continue }
    if (!taken.has('customer') && t.avgLen <= 40) { mapping[t.key] = 'customer'; taken.add('customer'); continue }
    if (!taken.has('contact') && t.avgLen <= 40) { mapping[t.key] = 'contact'; taken.add('contact'); continue }
    mapping[t.key] = 'remarks'
  }

  // A sheet with only a contact-like "Name" column: that name is the customer
  if (!Object.values(mapping).includes('customer')) {
    const contactKey = Object.keys(mapping).find((k) => mapping[k] === 'contact')
    if (contactKey) mapping[contactKey] = 'customer'
  }
  return mapping
}

/** Problems with a mapping that stop the import, and softer warnings. */
export function checkMapping(mapping: ColumnMapping): { errors: string[]; warnings: string[] } {
  const fields = Object.values(mapping)
  const count = (f: ImportField) => fields.filter((x) => x === f).length
  const errors: string[] = []
  const warnings: string[] = []

  if (count('problem') === 0) errors.push('Pick the column that describes the problem (set it to “Problem”).')
  if (count('customer') === 0 && count('contact') === 0)
    errors.push('Pick the column with the customer, site or company name (set it to “Customer / Site”).')
  for (const f of IMPORT_FIELDS) {
    if (!MULTI_FIELDS.has(f.value) && count(f.value) > 1)
      errors.push(`${count(f.value)} columns are set to “${f.label}”. Keep one and set the others to “Remarks” or “Don’t import”.`)
  }
  if (count('date') === 0) warnings.push('No date column: every complaint gets today’s date. Set the date column if your sheet has one.')
  if (count('customer') === 0) warnings.push('No customer column: the contact person’s name is used as the customer.')
  return { errors, warnings }
}

// ── Building complaints from rows ───────────────────────────────────────────

export type ImportRow = {
  sheet: string
  rowNumber: number
  complaintDate: string
  customerName: string
  contactName: string | null
  phone: string | null
  problem: string
  channel: ComplaintChannel | null
  technicianText: string | null
  status: ImportStatus | null
  resolvedDate: string | null
  resolvedBy: string | null
  resolution: string | null
  remarks: string | null
  /** Notes about how the row was read (shown in the review, row still imported). */
  notes: string[]
}

export type SkippedRow = { sheet: string; rowNumber: number; reason: string }

export type BuildResult = {
  rows: ImportRow[]
  skipped: SkippedRow[]
  /** Rows with nothing in the matched columns (spacer rows), not listed. */
  blankRows: number
}

export function buildRows(sheets: ParsedSheet[], mapping: ColumnMapping): BuildResult {
  const rows: ImportRow[] = []
  const skipped: SkippedRow[] = []
  let blankRows = 0
  const today = toLocalDateKey(new Date())

  for (const sheet of sheets) {
    const colsFor = (field: ImportField) => sheet.columns.filter((c) => mapping[c.key] === field)
    const one = (field: ImportField) => colsFor(field)[0]
    const dateCol = one('date')
    const resolvedCol = one('resolved_date')
    const monthFirst = detectMonthFirst(
      sheet.rows.flatMap((r) => [dateCol, resolvedCol].filter(Boolean).map((c) => r.cells[c!.index] ?? null))
    )
    const headerTexts = new Set(sheet.columns.map((c) => normalizeHeader(c.header)).filter(Boolean))
    const mappedCols = sheet.columns.filter((c) => mapping[c.key] && mapping[c.key] !== 'ignore')
    let lastDate: string | null = null

    for (const r of sheet.rows) {
      const get = (field: ImportField) => {
        const col = one(field)
        return col ? r.cells[col.index] ?? null : null
      }
      const text = (field: ImportField) => cellText(get(field))

      // Spacer rows and repeated header rows
      const filled = mappedCols.filter((c) => cellText(r.cells[c.index] ?? null) !== '')
      if (filled.length === 0) { blankRows++; continue }
      if (filled.every((c) => headerTexts.has(normalizeHeader(cellText(r.cells[c.index] ?? null))))) { blankRows++; continue }

      const notes: string[] = []
      const problem = text('problem')
      let customerName = text('customer')
      let contactName: string | null = text('contact') || null

      if (!problem) {
        // A row with only a serial number or a date is a spacer, not a complaint
        const meaningful = filled.filter((c) => !['date', 'resolved_date', 'status', 'channel'].includes(mapping[c.key]))
        if (meaningful.length === 0) { blankRows++; continue }
        skipped.push({ sheet: sheet.name, rowNumber: r.rowNumber, reason: 'No problem written' })
        continue
      }
      if (!customerName) {
        if (contactName) {
          customerName = contactName
          contactName = null
        } else {
          skipped.push({ sheet: sheet.name, rowNumber: r.rowNumber, reason: 'No customer or contact name' })
          continue
        }
      }

      // Date: the row's own, else the one above (sheets often leave repeats blank), else today
      let complaintDate = dateCol ? parseDateCell(get('date'), monthFirst) : null
      if (dateCol && !complaintDate) {
        const raw = text('date')
        if (raw) notes.push(`Date “${raw}” not understood`)
        complaintDate = lastDate
        if (complaintDate) notes.push('Date taken from the row above')
      }
      if (!complaintDate) {
        complaintDate = today
        if (dateCol) notes.push('No date: using today')
      }
      lastDate = complaintDate

      const resolvedRaw = text('resolved_date')
      const resolvedDate = resolvedCol ? parseDateCell(get('resolved_date'), monthFirst) : null
      const remarks: string[] = []
      if (resolvedRaw && !resolvedDate) remarks.push(`${one('resolved_date')!.header || 'Resolved date'}: ${resolvedRaw}`)

      const channelRaw = text('channel')
      const channel = channelRaw ? parseChannel(channelRaw) : null
      if (channel === 'other') remarks.push(`Source: ${channelRaw}`)

      const statusRaw = text('status')
      const status = statusRaw ? parseStatus(statusRaw) : null
      if (statusRaw && !status) {
        notes.push(`Status “${statusRaw}” not understood: kept in remarks`)
        remarks.push(`Status: ${statusRaw}`)
      }

      const phoneRaw = text('phone')
      const phone = parsePhone(phoneRaw)
      if (phoneRaw && !phone) remarks.push(`Phone: ${phoneRaw}`)
      else if (phoneRaw && /[\/,;]/.test(phoneRaw)) remarks.push(`Phones: ${phoneRaw}`)

      for (const col of colsFor('remarks')) {
        const v = r.cells[col.index] ?? null
        const value = v instanceof Date ? (ddmmyyyy(parseDateCell(v, monthFirst)) || cellText(v)) : cellText(v)
        if (value) remarks.push(col.header ? `${col.header}: ${value}` : value)
      }

      rows.push({
        sheet: sheet.name,
        rowNumber: r.rowNumber,
        complaintDate,
        customerName,
        contactName,
        phone,
        problem,
        channel,
        technicianText: text('technician') || null,
        status,
        resolvedDate,
        resolvedBy: text('resolved_by') || null,
        resolution: text('resolution') || null,
        remarks: remarks.length ? remarks.join('\n') : null,
        notes,
      })
    }
  }
  return { rows, skipped, blankRows }
}

/** Key used to spot the same complaint twice (in the file or already saved). */
export function duplicateKey(customerName: string, complaintDate: string, problem: string): string {
  return `${normalizeName(customerName)}|${complaintDate}|${normalizeHeader(problem).slice(0, 80)}`
}

// ── Export ──────────────────────────────────────────────────────────────────

export const EXPORT_HEADERS = [
  'Sr No', 'Date', 'Contact Person', 'Phone', 'Customer / Site', 'Problem', 'Source',
  'Technician', 'Status', 'Added By', 'Resolved On', 'Resolved By', 'Resolution', 'Remarks',
] as const

const EXPORT_WIDTHS = [7, 12, 20, 15, 26, 45, 11, 18, 15, 18, 12, 18, 30, 30]

function ddmmyyyy(key: string | null): string {
  if (!key) return ''
  const [y, m, d] = key.split('-')
  return `${d}/${m}/${y}`
}

export function exportComplaintsXlsx(complaints: Complaint[], technicianName: (id: string | null) => string | null, fileLabel = 'Complaints') {
  const rows = complaints.map((c, i) => ({
    'Sr No': i + 1,
    'Date': ddmmyyyy(c.complaint_date),
    'Contact Person': c.contact_name || '',
    'Phone': c.customer_phone || '',
    'Customer / Site': c.customer_name,
    'Problem': c.problem_note,
    'Source': c.channel ? COMPLAINT_CHANNEL_LABELS[c.channel] : '',
    'Technician': technicianName(c.technician_id) || '',
    'Status': COMPLAINT_STATUS_LABELS[complaintDisplayStatus(c)],
    'Added By': c.created_by_name,
    'Resolved On': c.resolved_at ? ddmmyyyy(toLocalDateKey(new Date(c.resolved_at))) : '',
    'Resolved By': c.status === 'resolved' ? c.resolved_by_name || '' : '',
    'Resolution': c.resolution_note || '',
    'Remarks': c.remarks || '',
  }))
  const ws = XLSX.utils.json_to_sheet(rows, { header: [...EXPORT_HEADERS] })
  ws['!cols'] = EXPORT_WIDTHS.map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Complaints')
  XLSX.writeFile(wb, `${fileLabel}_${toLocalDateKey(new Date())}.xlsx`)
}

export function downloadImportTemplate() {
  const example = [
    { 'Sr No': 1, 'Date': '05/12/2026', 'Contact Person': 'HR', 'Phone': '85400 42222', 'Customer / Site': 'Amnora', 'Problem': 'Ground floor: water pressure low', 'Source': 'WhatsApp', 'Technician': 'Rahul', 'Status': 'Pending', 'Added By': '', 'Resolved On': '', 'Resolved By': '', 'Resolution': '', 'Remarks': '' },
    { 'Sr No': 2, 'Date': '06/12/2026', 'Contact Person': 'Bhagyashree', 'Phone': '', 'Customer / Site': 'Octillion 700', 'Problem': 'HPP leakage', 'Source': 'Call', 'Technician': 'Ravi', 'Status': 'Done', 'Added By': '', 'Resolved On': '07/12/2026', 'Resolved By': 'Ravi', 'Resolution': 'Changed pump seal', 'Remarks': '' },
  ]
  const ws = XLSX.utils.json_to_sheet(example, { header: [...EXPORT_HEADERS] })
  ws['!cols'] = EXPORT_WIDTHS.map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Complaints')
  XLSX.writeFile(wb, 'Complaints_import_template.xlsx')
}
