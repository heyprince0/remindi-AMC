'use client'

import { useEffect, useState, useMemo, useRef, useCallback, type ChangeEvent } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { DashboardLayout } from '@/components/dashboard-layout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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
import { calculateNextServiceDate, supabase, type Technician, type TechnicianJob, type Customer, type Contract, type ServiceHistory } from '@/lib/supabase'
import { useAuth } from '@/lib/auth-context'
import { COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS, complaintDisplayStatus, complaintHistoryDate, complaintHistoryNotes, complaintHistoryTitle, type Complaint } from '@/lib/complaints'
import {
  ArrowLeft, Phone, Wrench, Plus, CheckCircle2, Trash2, Pen,
  CalendarIcon, X, ScanBarcode, Camera, Loader2,
  Wallet, Receipt, IndianRupee, TrendingDown, TrendingUp,
  ImageIcon, MapPin, StickyNote, QrCode, CalendarDays, HandCoins,
  EyeOff, Tag, Cpu, PackageOpen, MessageSquareWarning, Play,
} from 'lucide-react'
import { toast } from 'sonner'
import { AddTechnicianJobModal } from '@/components/add-technician-job-modal'
import { Input } from '@/components/ui/input'
import ScanBarcodeDialog from '../../stocks/components/ScanBarcodeDialog'
import { TechnicianAttendanceScanner } from '@/components/technician-attendance-scanner'
import { TechnicianAttendanceCalendar } from '@/components/technician-attendance-calendar'
import SignaturePad, { type SignaturePadRef } from '@/components/SignaturePad'

// ─── Phone masking utility ───────────────────────────────────────────────────
function maskPhone(phone: string, visibleDigits = 4): string {
  if (!phone) return ''
  const raw = phone.trim()
  const ccMatch = raw.match(/^(\+\d{1,3})\s*(.*)$/)
  let countryCode = ''
  let digits = raw
  if (ccMatch) {
    countryCode = ccMatch[1]
    digits = ccMatch[2].replace(/\D/g, '')
  } else {
    digits = raw.replace(/\D/g, '')
  }
  if (digits.length <= visibleDigits) return raw
  const masked = 'x'.repeat(digits.length - visibleDigits) + digits.slice(-visibleDigits)
  return countryCode ? `${countryCode} ${masked}` : masked
}

// Local-time YYYY-MM-DD (avoids the UTC shift that toISOString() causes)
function toLocalYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ─── Types ──────────────────────────────────────────────────────────────────

type HistoryPeriod = 'today' | 'week' | 'month' | 'day' | 'custom'

interface JobWithCustomer extends TechnicianJob {
  customerName: string | null
}

interface UsedItem {
  name: string
  qty: number
  price?: number
}

interface HistoryDisplayItem {
  id: string
  completedDate: string | null
  title: string
  customerName: string | null
  source: 'manual' | 'service_alert' | 'service_history' | 'complaint'
  notes: string | null
  photoUrl: string | null
  contractId: string | null
  items: UsedItem[]
  customerSignatureUrl?: string | null
}

interface TechnicianFund {
  id: string
  amount: number
  notes: string | null
  given_at: string
  given_by: string | null
}

interface TechnicianExpense {
  id: string
  amount: number
  category: string
  description: string | null
  receipt_url: string | null
  expense_date: string
  created_at: string
}

interface TechnicianCollection {
  id: string
  amount: number
  payment_mode: string
  collected_date: string
  customer_id: string | null
  contract_id: string | null
  notes: string | null
  created_at: string
  received_at: string | null
  customer_name?: string | null
}

const EXPENSE_CATEGORIES = [
  'Fuel',
  'Food',
  'Transport',
  'Tools',
  'Spare Parts',
  'Other',
]

const PAYMENT_MODES = ['Cash', 'UPI', 'Cheque', 'Bank Transfer', 'Other']

// ─── Component ───────────────────────────────────────────────────────────────

export default function TechnicianDetailPage() {
  const router = useRouter()
  const params = useParams()
  const { user, role } = useAuth()
  const technicianId = params.id as string

  // ── Core state ──────────────────────────────────────────────────────────
  const [technician, setTechnician] = useState<Technician | null>(null)
  const [assignedJobs, setAssignedJobs] = useState<JobWithCustomer[]>([])
  // Open complaints assigned to this technician; once resolved they move to Job History
  const [assignedComplaints, setAssignedComplaints] = useState<Complaint[]>([])
  const [complaintToResolve, setComplaintToResolve] = useState<Complaint | null>(null)
  const [complaintResolution, setComplaintResolution] = useState('')
  const [complaintBusyId, setComplaintBusyId] = useState<string | null>(null)
  const [jobHistory, setJobHistory] = useState<HistoryDisplayItem[]>([])
  const [loading, setLoading] = useState(true)
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [isOwnProfile, setIsOwnProfile] = useState(false)
  const [statusEditMode, setStatusEditMode] = useState(false)
  const [statusValue, setStatusValue] = useState('')
  // Job history filter: defaults to this week (daily/weekly work); other dates via the filter
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>('week')
  const [historyDateFilter, setHistoryDateFilter] = useState<string>(() => toLocalYMD(new Date()))
  const [historyMonth, setHistoryMonth] = useState<string>(() => toLocalYMD(new Date()).slice(0, 7))
  const [historyFrom, setHistoryFrom] = useState<string>('')
  const [historyTo, setHistoryTo] = useState<string>('')
  const HISTORY_PAGE_SIZE = 10
  const [historyVisibleCount, setHistoryVisibleCount] = useState<number>(HISTORY_PAGE_SIZE)
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false)
  const [jobToComplete, setJobToComplete] = useState<JobWithCustomer | null>(null)
  const [feedbackNotes, setFeedbackNotes] = useState('')
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null)
  const [isCompleting, setIsCompleting] = useState(false)
  const customerSigRef = useRef<SignaturePadRef | null>(null)
  const [customerSigDataUrl, setCustomerSigDataUrl] = useState<string | null>(null)
  const [photoModalUrl, setPhotoModalUrl] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [scanDialogOpen, setScanDialogOpen] = useState(false)

  // ── Items used (complete dialog) ────────────────────────────────────────
  const [usedItems, setUsedItems] = useState<UsedItem[]>([])
  const [itemInputName, setItemInputName] = useState('')
  const [itemInputQty, setItemInputQty] = useState('1')
  const [itemInputPrice, setItemInputPrice] = useState('')
  // org-wide suggestions: distinct item names from past completed jobs
  const [allItemNames, setAllItemNames] = useState<string[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const itemNameInputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)

  // filtered suggestions based on what the user is typing
  // source = DB history (allItemNames) + names already added in this session (usedItems)
  // Dedupe is case-insensitive; prefix matches rank above substring matches.
  const filteredSuggestions = useMemo(() => {
    // Merge history + current session, case-insensitive. Session casing wins.
    const seen = new Map<string, string>()
    usedItems.forEach((i) => {
      const t = i.name.trim()
      if (t) seen.set(t.toLowerCase(), t)
    })
    allItemNames.forEach((n) => {
      const t = n.trim()
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t)
    })
    const combined = Array.from(seen.values()).sort((a, b) => a.localeCompare(b))

    const q = itemInputName.trim().toLowerCase()
    if (!q) return combined.slice(0, 8)

    // Prefix matches first, then substring matches — feels much smarter while typing
    const prefix: string[] = []
    const substring: string[] = []
    for (const n of combined) {
      const lower = n.toLowerCase()
      if (lower.startsWith(q)) prefix.push(n)
      else if (lower.includes(q)) substring.push(n)
    }
    return [...prefix, ...substring].slice(0, 8)
  }, [itemInputName, allItemNames, usedItems])

  // Items total (sum of price × qty for priced items)
  const itemsTotal = useMemo(
    () => usedItems.reduce((sum, i) => sum + (i.price || 0) * i.qty, 0),
    [usedItems]
  )

  // History detail dialog
  const [historyDetailOpen, setHistoryDetailOpen] = useState(false)
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<HistoryDisplayItem | null>(null)

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [jobToDelete, setJobToDelete] = useState<JobWithCustomer | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Delete job history entry
  const [deleteHistoryDialogOpen, setDeleteHistoryDialogOpen] = useState(false)
  const [historyToDelete, setHistoryToDelete] = useState<HistoryDisplayItem | null>(null)
  const [deletingHistory, setDeletingHistory] = useState(false)

  // ── Attendance popup states ─────────────────────────────────────────────
  const [attendanceCalendarOpen, setAttendanceCalendarOpen] = useState(false)
  const [attendanceScannerOpen, setAttendanceScannerOpen] = useState(false)

  // ── Customer info popup state ───────────────────────────────────────────
  const [customerInfoOpen, setCustomerInfoOpen] = useState(false)
  const [customerInfo, setCustomerInfo] = useState<Customer | null>(null)
  const [customerInfoLoading, setCustomerInfoLoading] = useState(false)

  // ── Expenses state ─────────────────────────────────────────────────────
  const [funds, setFunds] = useState<TechnicianFund[]>([])
  const [expenses, setExpenses] = useState<TechnicianExpense[]>([])
  const [loadingExpenses, setLoadingExpenses] = useState(false)

  // ── Month filter ────────────────────────────────────────────────────────
  // Default to the current month so users see this month's data by default.
  // They can still switch to "All Time" or pick a past month from the filter.
  const [monthFilter, setMonthFilter] = useState<string>(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })

  // Give Funds dialog
  const [fundDialogOpen, setFundDialogOpen] = useState(false)
  const [fundAmount, setFundAmount] = useState('')
  const [fundNotes, setFundNotes] = useState('')
  const [isSubmittingFund, setIsSubmittingFund] = useState(false)

  // Add Expense dialog
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false)
  const [expenseAmount, setExpenseAmount] = useState('')
  const [expenseCategory, setExpenseCategory] = useState('')
  const [expenseDescription, setExpenseDescription] = useState('')
  const [expenseDate, setExpenseDate] = useState<string>(new Date().toISOString().split('T')[0])
  const [expenseReceiptFile, setExpenseReceiptFile] = useState<File | null>(null)
  const [expenseReceiptPreview, setExpenseReceiptPreview] = useState<string | null>(null)
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false)
  const receiptInputRef = useRef<HTMLInputElement>(null)

  // Delete expense
  const [deleteExpenseDialogOpen, setDeleteExpenseDialogOpen] = useState(false)
  const [expenseToDelete, setExpenseToDelete] = useState<TechnicianExpense | null>(null)
  const [deletingExpense, setDeletingExpense] = useState(false)

  // Receipt lightbox
  const [receiptModalUrl, setReceiptModalUrl] = useState<string | null>(null)

  // ── Collections state ───────────────────────────────────────────────────
  const [collections, setCollections] = useState<TechnicianCollection[]>([])
  const [collectionDialogOpen, setCollectionDialogOpen] = useState(false)
  const [collectionAmount, setCollectionAmount] = useState('')
  const [collectionMode, setCollectionMode] = useState('Cash')
  const [collectionDate, setCollectionDate] = useState<string>(new Date().toISOString().split('T')[0])
  const [collectionNotes, setCollectionNotes] = useState('')
  const [isSubmittingCollection, setIsSubmittingCollection] = useState(false)
  const [deleteCollectionDialogOpen, setDeleteCollectionDialogOpen] = useState(false)
  const [collectionToDelete, setCollectionToDelete] = useState<TechnicianCollection | null>(null)
  const [deletingCollection, setDeletingCollection] = useState(false)

  // ── Customer privacy setting ─────────────────────────────────────────────
  const [hideCustomerInfo, setHideCustomerInfo] = useState(false)

  // ── Month filter helpers ────────────────────────────────────────────────
  const formatMonthLabel = (ym: string) => {
    const [y, m] = ym.split('-')
    const d = new Date(parseInt(y), parseInt(m) - 1, 1)
    return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  }

  const availableMonths = useMemo(() => {
    const months = new Set<string>()
    // Always include the current month so the default selection
    // renders a label even when no transactions exist yet this month.
    const now = new Date()
    months.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)
    funds.forEach((f) => { if (f.given_at) months.add(f.given_at.slice(0, 7)) })
    expenses.forEach((e) => { if (e.expense_date) months.add(e.expense_date.slice(0, 7)) })
    collections.forEach((c) => { if (c.collected_date) months.add(c.collected_date.slice(0, 7)) })
    return Array.from(months).sort((a, b) => b.localeCompare(a))
  }, [funds, expenses, collections])

  const filteredFunds = useMemo(() => {
    if (monthFilter === 'all') return funds
    return funds.filter((f) => f.given_at.slice(0, 7) === monthFilter)
  }, [funds, monthFilter])

  const filteredExpenses = useMemo(() => {
    if (monthFilter === 'all') return expenses
    return expenses.filter((e) => e.expense_date.slice(0, 7) === monthFilter)
  }, [expenses, monthFilter])

  const filteredCollections = useMemo(() => {
    if (monthFilter === 'all') return collections
    return collections.filter((c) => c.collected_date.slice(0, 7) === monthFilter)
  }, [collections, monthFilter])

    // ── Computed expense summary ────────────────────────────────────────────
  const totalFundsGiven = useMemo(
    () => filteredFunds.reduce((sum, f) => sum + Number(f.amount), 0),
    [filteredFunds]
  )
  const totalSpent = useMemo(
    () => filteredExpenses.reduce((sum, e) => sum + Number(e.amount), 0),
    [filteredExpenses]
  )
  // Collections are tracked on their own card and are intentionally NOT
  // folded into the balance. Net Balance reflects only the technician's
  // float: funds given − expenses spent.
  const totalCollected = useMemo(
    () => filteredCollections.filter((c) => !c.received_at).reduce((sum, c) => sum + Number(c.amount), 0),
    [filteredCollections]
  )
  const balance = totalFundsGiven - totalSpent

  // ── Org ID loader ───────────────────────────────────────────────────────
  useEffect(() => {
    if (user?.id) {
      supabase
        .from('memberships')
        .select('org_id')
        .eq('user_id', user.id)
        .single()
        .then(({ data, error }) => {
          if (error) {
            console.error('Failed to fetch organization:', error)
            toast.error('Could not determine your organization')
          } else if (data?.org_id) {
            setCurrentOrgId(data.org_id)
          }
        })
    }
  }, [user?.id])

  // ── Fetch org security setting ──────────────────────────────────────────
  useEffect(() => {
    if (!currentOrgId) return
    supabase
      .from('organizations')
      .select('hide_customer_info')
      .eq('id', currentOrgId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setHideCustomerInfo(data.hide_customer_info ?? false)
      })
  }, [currentOrgId])

  useEffect(() => {
    if (currentOrgId && technicianId) {
      if (role === 'technician' && user?.id) {
        supabase
          .from('technicians')
          .select('linked_user_id')
          .eq('id', technicianId)
          .eq('org_id', currentOrgId)
          .single()
          .then(({ data, error }) => {
            if (error || !data) {
              router.push('/technicians')
              return
            }
            if (data.linked_user_id && data.linked_user_id !== user.id) {
              router.push('/technicians')
              return
            }
            setIsOwnProfile(data.linked_user_id === user.id)
            loadTechnicianDetails()
          })
      } else {
        loadTechnicianDetails()
        loadExpenses()
      }
    }
  }, [currentOrgId, technicianId, role, user?.id, router])

  // ── Data loaders ────────────────────────────────────────────────────────
  const loadTechnicianDetails = async () => {
    try {
      if (!currentOrgId) return

      const { data: technicianData, error: technicianError } = await supabase
        .from('technicians')
        .select('*')
        .eq('id', technicianId)
        .eq('org_id', currentOrgId)
        .single()

      if (technicianError) throw technicianError
      if (!technicianData) {
        toast.error('Technician not found')
        router.push('/technicians')
        return
      }

      setTechnician(technicianData as Technician)
      setStatusValue(technicianData.status)

      const { data: assignedJobsData, error: assignedJobsError } = await supabase
        .from('technician_jobs')
        .select('*')
        .eq('technician_id', technicianId)
        .eq('status', 'pending')
        .eq('org_id', currentOrgId)
        .order('due_date', { ascending: true, nullsFirst: true })

      if (assignedJobsError) throw assignedJobsError

      const { data: customersData, error: customersError } = await supabase
        .from('customers')
        .select('*')
        .eq('org_id', currentOrgId)

      if (customersError) throw customersError

      const assignedJobsWithCustomer = (assignedJobsData as TechnicianJob[]).map((job) => {
        const customer = (customersData as Customer[])?.find((c) => c.id === job.customer_id)
        return { ...job, customerName: customer?.name || null }
      })

      setAssignedJobs(assignedJobsWithCustomer)

      const { data: historyJobsData, error: historyJobsError } = await supabase
        .from('technician_jobs')
        .select('*')
        .eq('technician_id', technicianId)
        .eq('status', 'completed')
        .eq('org_id', currentOrgId)
        .order('completed_at', { ascending: false })

      if (historyJobsError) throw historyJobsError

      const historyFromJobs: HistoryDisplayItem[] = (historyJobsData as TechnicianJob[]).map((job) => {
        const customer = (customersData as Customer[])?.find((c) => c.id === job.customer_id)
        return {
          id: `job-${job.id}`,
          completedDate: job.completed_at ? job.completed_at.split('T')[0] : null,
          title: job.title,
          customerName: customer?.name || null,
          source: job.source === 'service_alert' ? 'service_alert' : 'manual',
          notes: job.notes,
          photoUrl: job.photo_url,
          contractId: job.contract_id,
          items: Array.isArray((job as any).items_used)
            ? (job as any).items_used.map((i: any) => ({ name: i.name, qty: i.qty, price: i.price }))
            : [],
          customerSignatureUrl: (job as any).customer_signature_url || null,
        }
      })

      const { data: serviceHistoryData, error: serviceHistoryError } = await supabase
        .from('service_history')
        .select('*')
        .eq('technician_id', technicianId)
        .eq('org_id', currentOrgId)
        .order('service_date', { ascending: false })

      if (serviceHistoryError) throw serviceHistoryError

      const contractIds = ((serviceHistoryData as ServiceHistory[]) || [])
        .map((r) => r.contract_id)
        .filter((id): id is string => !!id)

      let contractsData: Contract[] = []
      if (contractIds.length > 0) {
        const { data: contractsResult, error: contractsError } = await supabase
          .from('contracts')
          .select('*')
          .in('id', contractIds)
          .eq('org_id', currentOrgId)

        if (contractsError) throw contractsError
        contractsData = (contractsResult as Contract[]) || []
      }

      const historyFromServiceHistory: HistoryDisplayItem[] = ((serviceHistoryData as ServiceHistory[]) || []).map((record) => {
        const contract = contractsData.find((c) => c.id === record.contract_id)
        const customer = contract
          ? (customersData as Customer[])?.find((c) => c.id === contract.customer_id)
          : undefined
        return {
          id: `sh-${record.id}`,
          completedDate: record.service_date,
          title: contract?.contract_name || 'Service Record',
          customerName: customer?.name || null,
          source: 'service_history',
          notes: record.notes,
          photoUrl: record.photo_url,
          contractId: record.contract_id,
          items: Array.isArray((record as any).items_used)
            ? (record as any).items_used.map((i: any) => ({ name: i.name, qty: i.qty, price: i.price }))
            : [],
          customerSignatureUrl: (record as any).customer_signature_url || null,
        }
      })

      const jobCompletionKeys = new Set(
        historyFromJobs
          .filter((item) => item.contractId && item.completedDate)
          .map((item) => `${item.contractId}|${item.completedDate}`)
      )
      const dedupedHistoryFromServiceHistory = historyFromServiceHistory.filter((item) => {
        if (!item.contractId || !item.completedDate) return true
        return !jobCompletionKeys.has(`${item.contractId}|${item.completedDate}`)
      })

      // Complaints assigned to this technician: open ones are assigned jobs,
      // resolved ones are part of the job history.
      const { data: complaintsData, error: complaintsError } = await supabase
        .from('complaints')
        .select('*')
        .eq('org_id', currentOrgId)
        .eq('technician_id', technicianId)

      if (complaintsError) throw complaintsError

      const technicianComplaints = (complaintsData as Complaint[]) || []
      setAssignedComplaints(
        technicianComplaints
          .filter((c) => c.status !== 'resolved')
          .sort((a, b) => a.complaint_date.localeCompare(b.complaint_date))
      )

      const historyFromComplaints: HistoryDisplayItem[] = technicianComplaints.filter((c) => c.status === 'resolved').map((c) => {
        const customer = c.customer_id ? (customersData as Customer[])?.find((cu) => cu.id === c.customer_id) : undefined
        return {
          id: `cmp-${c.id}`,
          completedDate: complaintHistoryDate(c),
          title: complaintHistoryTitle(c),
          customerName: customer?.name || c.customer_name,
          source: 'complaint',
          notes: complaintHistoryNotes(c),
          photoUrl: null,
          contractId: null,
          items: [],
          customerSignatureUrl: null,
        }
      })

      const combinedHistory = [...historyFromJobs, ...dedupedHistoryFromServiceHistory, ...historyFromComplaints].sort((a, b) => {
        if (!a.completedDate) return 1
        if (!b.completedDate) return -1
        return b.completedDate.localeCompare(a.completedDate)
      })

      setJobHistory(combinedHistory)
    } catch (error) {
      console.error('Error loading technician details:', error)
      toast.error('Failed to load technician details')
    } finally {
      setLoading(false)
    }
  }

  const loadExpenses = async () => {
    if (!currentOrgId) return
    setLoadingExpenses(true)
    try {
      const [
        { data: fundsData, error: fundsError },
        { data: expensesData, error: expensesError },
        { data: collectionsData, error: collectionsError },
      ] = await Promise.all([
        supabase
          .from('technician_funds')
          .select('*')
          .eq('technician_id', technicianId)
          .eq('org_id', currentOrgId)
          .order('given_at', { ascending: false }),
        supabase
          .from('technician_expenses')
          .select('*')
          .eq('technician_id', technicianId)
          .eq('org_id', currentOrgId)
          .order('expense_date', { ascending: false }),
        supabase
          .from('technician_collections')
          .select('*')
          .eq('technician_id', technicianId)
          .eq('org_id', currentOrgId)
          .order('collected_date', { ascending: false }),
      ])

      if (fundsError) throw fundsError
      if (expensesError) throw expensesError
      if (collectionsError) throw collectionsError

      setFunds((fundsData as TechnicianFund[]) || [])
      setExpenses((expensesData as TechnicianExpense[]) || [])
      setCollections((collectionsData as TechnicianCollection[]) || [])
    } catch (error) {
      console.error('Error loading expenses:', error)
      toast.error('Failed to load expense data')
    } finally {
      setLoadingExpenses(false)
    }
  }

  // ── Load item suggestions from past completed jobs (org-wide) ───────────
  const loadItemSuggestions = useCallback(async () => {
    if (!currentOrgId) return
    try {
      const namesByKey = new Map<string, string>()
      const pageSize = 500
      let offset = 0
      let hasMore = true

      while (hasMore) {
        const { data, error } = await supabase
          .from('technician_jobs')
          .select('items_used')
          .eq('org_id', currentOrgId)
          .eq('status', 'completed')
          .not('items_used', 'is', null)
          .range(offset, offset + pageSize - 1)

        if (error) throw error

        for (const row of data ?? []) {
          let items: unknown = row.items_used
          if (typeof items === 'string') {
            try {
              items = JSON.parse(items)
            } catch {
              continue
            }
          }
          if (!Array.isArray(items)) continue

          for (const item of items) {
            if (!item || typeof item !== 'object' || !('name' in item)) continue
            const name = typeof item.name === 'string' ? item.name.trim() : ''
            if (name && !namesByKey.has(name.toLocaleLowerCase())) {
              namesByKey.set(name.toLocaleLowerCase(), name)
            }
          }
        }

        hasMore = (data?.length ?? 0) === pageSize
        offset += pageSize
      }

      setAllItemNames(Array.from(namesByKey.values()).sort((a, b) => a.localeCompare(b)))
    } catch (err) {
      console.error('Failed to load item suggestions from completed jobs:', err)
    }
  }, [currentOrgId])

  useEffect(() => {
    if (currentOrgId) loadItemSuggestions()
  }, [currentOrgId, loadItemSuggestions])

  // ── Close suggestion dropdown on outside click ──────────────────────────
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(e.target as Node) &&
        itemNameInputRef.current &&
        !itemNameInputRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // ── Customer info popup ────────────────────────────────────────────────
  const openCustomerInfo = async (customerId: string) => {
    if (!currentOrgId) return
    setCustomerInfoOpen(true)
    setCustomerInfoLoading(true)
    setCustomerInfo(null)
    try {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('id', customerId)
        .eq('org_id', currentOrgId)
        .single()
      if (error) throw error
      setCustomerInfo(data as Customer)
    } catch (err) {
      console.error('Error loading customer info:', err)
      toast.error('Failed to load customer info')
      setCustomerInfoOpen(false)
    } finally {
      setCustomerInfoLoading(false)
    }
  }

  // ── Photo helpers ──────────────────────────────────────────────────────
  const compressPhoto = (file: File): Promise<Blob> =>
    new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => {
        const scale = Math.min(1, 1280 / image.width)
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(image.width * scale)
        canvas.height = Math.round(image.height * scale)
        const context = canvas.getContext('2d')
        if (!context) { reject(new Error('Could not prepare image')); return }
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not compress image')), 'image/jpeg', 0.75)
      }
      image.onerror = () => reject(new Error('Could not read image'))
      image.src = URL.createObjectURL(file)
    })

  const handlePhotoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl)
    setSelectedPhoto(file)
    setPhotoPreviewUrl(URL.createObjectURL(file))
  }

  const clearSelectedPhoto = () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl)
    setSelectedPhoto(null)
    setPhotoPreviewUrl(null)
    if (photoInputRef.current) photoInputRef.current.value = ''
  }

  // ── Receipt helpers ────────────────────────────────────────────────────
  const handleReceiptChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (expenseReceiptPreview) URL.revokeObjectURL(expenseReceiptPreview)
    setExpenseReceiptFile(file)
    setExpenseReceiptPreview(URL.createObjectURL(file))
  }

  const clearReceipt = () => {
    if (expenseReceiptPreview) URL.revokeObjectURL(expenseReceiptPreview)
    setExpenseReceiptFile(null)
    setExpenseReceiptPreview(null)
    if (receiptInputRef.current) receiptInputRef.current.value = ''
  }

  const resetExpenseDialog = () => {
    setExpenseAmount('')
    setExpenseCategory('')
    setExpenseDescription('')
    setExpenseDate(new Date().toISOString().split('T')[0])
    clearReceipt()
  }

  const resetFundDialog = () => {
    setFundAmount('')
    setFundNotes('')
  }

  const resetCollectionDialog = () => {
    setCollectionAmount('')
    setCollectionMode('Cash')
    setCollectionDate(new Date().toISOString().split('T')[0])
    setCollectionNotes('')
  }

  // ── Log Collection ────────────────────────────────────────────────────
  const handleLogCollection = async () => {
    if (!currentOrgId || !user) return
    const amt = parseFloat(collectionAmount)
    if (!collectionAmount || isNaN(amt) || amt <= 0) {
      toast.error('Please enter a valid amount')
      return
    }
    if (!collectionDate) {
      toast.error('Please select a date')
      return
    }
    setIsSubmittingCollection(true)
    try {
      const { error } = await supabase.from('technician_collections').insert({
        org_id: currentOrgId,
        technician_id: technicianId,
        amount: amt,
        payment_mode: collectionMode,
        collected_date: collectionDate,
        notes: collectionNotes.trim() || null,
        created_by: user.id,
      })
      if (error) throw error
      toast.success('Collection recorded successfully')
      setCollectionDialogOpen(false)
      resetCollectionDialog()
      loadExpenses()
    } catch (error) {
      console.error('Error logging collection:', error)
      toast.error('Failed to record collection')
    } finally {
      setIsSubmittingCollection(false)
    }
  }

  // ── Delete Collection ─────────────────────────────────────────────────
  const handleConfirmDeleteCollection = async () => {
    if (!currentOrgId || !collectionToDelete || deletingCollection) return
    setDeletingCollection(true)
    try {
      const { error } = await supabase
        .from('technician_collections')
        .delete()
        .eq('id', collectionToDelete.id)
        .eq('org_id', currentOrgId)
      if (error) throw error
      toast.success('Collection deleted')
      setCollections((prev) => prev.filter((c) => c.id !== collectionToDelete.id))
      setDeleteCollectionDialogOpen(false)
      setCollectionToDelete(null)
    } catch (error) {
      console.error('Error deleting collection:', error)
      toast.error('Failed to delete collection')
    } finally {
      setDeletingCollection(false)
    }
  }

  // ── Mark Received ─────────────────────────────────────────────────────
  const [markingReceivedId, setMarkingReceivedId] = useState<string | null>(null)

  const handleMarkReceived = async (col: TechnicianCollection) => {
    if (!currentOrgId || markingReceivedId) return
    setMarkingReceivedId(col.id)
    try {
      const { error } = await supabase
        .from('technician_collections')
        .update({ received_at: new Date().toISOString() })
        .eq('id', col.id)
        .eq('org_id', currentOrgId)
      if (error) throw error
      toast.success(`${formatCurrency(col.amount)} marked as received`)
      setCollections((prev) =>
        prev.map((c) => c.id === col.id ? { ...c, received_at: new Date().toISOString() } : c)
      )
    } catch (err) {
      console.error(err)
      toast.error('Failed to mark as received')
    } finally {
      setMarkingReceivedId(null)
    }
  }

  // ── Give Funds ────────────────────────────────────────────────────────
  const handleGiveFunds = async () => {
    if (!currentOrgId || !user) return
    const amt = parseFloat(fundAmount)
    if (!fundAmount || isNaN(amt) || amt <= 0) {
      toast.error('Please enter a valid amount')
      return
    }
    setIsSubmittingFund(true)
    try {
      const { error } = await supabase.from('technician_funds').insert({
        org_id: currentOrgId,
        technician_id: technicianId,
        amount: amt,
        notes: fundNotes.trim() || null,
        given_by: user.id,
        given_at: new Date().toISOString(),
      })
      if (error) throw error
      toast.success('Funds given successfully')
      setFundDialogOpen(false)
      resetFundDialog()
      loadExpenses()
    } catch (error) {
      console.error('Error giving funds:', error)
      toast.error('Failed to record funds')
    } finally {
      setIsSubmittingFund(false)
    }
  }

  // ── Add Expense ───────────────────────────────────────────────────────
  const handleAddExpense = async () => {
    if (!currentOrgId || !user) return
    const amt = parseFloat(expenseAmount)
    if (!expenseAmount || isNaN(amt) || amt <= 0) {
      toast.error('Please enter a valid amount')
      return
    }
    if (!expenseCategory) {
      toast.error('Please select a category')
      return
    }
    if (!expenseDate) {
      toast.error('Please select a date')
      return
    }
    setIsSubmittingExpense(true)
    try {
      let receiptUrl: string | null = null

      if (expenseReceiptFile) {
        try {
          const compressed = await compressPhoto(expenseReceiptFile)
          const path = `${currentOrgId}/${technicianId}-${Date.now()}.jpg`
          const { error: uploadError } = await supabase.storage
            .from('expense-receipts')
            .upload(path, compressed, { contentType: 'image/jpeg', upsert: false })
          if (uploadError) throw uploadError
          receiptUrl = supabase.storage.from('expense-receipts').getPublicUrl(path).data.publicUrl
        } catch (uploadErr) {
          console.error('Receipt upload failed:', uploadErr)
          toast.warning('Expense will be saved, but the receipt photo failed to upload')
        }
      }

      const { error } = await supabase.from('technician_expenses').insert({
        org_id: currentOrgId,
        technician_id: technicianId,
        amount: amt,
        category: expenseCategory,
        description: expenseDescription.trim() || null,
        receipt_url: receiptUrl,
        expense_date: expenseDate,
        created_by: user.id,
      })
      if (error) throw error
      toast.success('Expense added successfully')
      setExpenseDialogOpen(false)
      resetExpenseDialog()
      loadExpenses()
    } catch (error) {
      console.error('Error adding expense:', error)
      toast.error('Failed to add expense')
    } finally {
      setIsSubmittingExpense(false)
    }
  }

  // ── Delete Expense ────────────────────────────────────────────────────
  const handleConfirmDeleteExpense = async () => {
    if (!currentOrgId || !expenseToDelete || deletingExpense) return
    setDeletingExpense(true)
    try {
      const { error } = await supabase
        .from('technician_expenses')
        .delete()
        .eq('id', expenseToDelete.id)
        .eq('org_id', currentOrgId)
      if (error) throw error
      toast.success('Expense deleted')
      setExpenses((prev) => prev.filter((e) => e.id !== expenseToDelete.id))
      setDeleteExpenseDialogOpen(false)
      setExpenseToDelete(null)
    } catch (error) {
      console.error('Error deleting expense:', error)
      toast.error('Failed to delete expense')
    } finally {
      setDeletingExpense(false)
    }
  }

  // ── Items used helpers ────────────────────────────────────────────────
  const handleAddUsedItem = () => {
    const name = itemInputName.trim()
    if (!name) { toast.error('Enter an item name'); return }
    const qty = parseFloat(itemInputQty)
    if (isNaN(qty) || qty <= 0) { toast.error('Enter a valid quantity'); return }
    const price = itemInputPrice.trim() ? parseFloat(itemInputPrice) : undefined
    // If same name already added, increment qty instead of duplicating
    const existingIdx = usedItems.findIndex((i) => i.name.toLowerCase() === name.toLowerCase())
    if (existingIdx !== -1) {
      setUsedItems((prev) =>
        prev.map((item, idx) => idx === existingIdx ? { ...item, qty: item.qty + qty, price: price ?? item.price } : item)
      )
    } else {
      setUsedItems((prev) => [...prev, { name, qty, price }])
    }
    setItemInputName('')
    setItemInputQty('1')
    setItemInputPrice('')
    setShowSuggestions(false)
    itemNameInputRef.current?.focus()
  }

  const handleRemoveUsedItem = (index: number) => {
    setUsedItems((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSelectSuggestion = (name: string) => {
    setItemInputName(name)
    setShowSuggestions(false)
    document.getElementById('item-qty-input')?.focus()
  }

  // ── Complaint actions (assigned complaints) ───────────────────────────
  /** Name saved as "resolved by" and on history entries. */
  const getMyName = async (): Promise<string> => {
    if (!user || !currentOrgId) return 'Team member'
    if (role === 'technician') {
      if (isOwnProfile && technician?.name) return technician.name
      const { data } = await supabase
        .from('technicians')
        .select('name')
        .eq('org_id', currentOrgId)
        .eq('linked_user_id', user.id)
        .maybeSingle()
      return data?.name || user.email || 'Technician'
    }
    const [{ data: membership }, { data: profile }] = await Promise.all([
      supabase.from('memberships').select('display_name').eq('user_id', user.id).eq('org_id', currentOrgId).maybeSingle(),
      supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    ])
    return membership?.display_name || profile?.full_name || user.email || 'Team member'
  }

  const updateAssignedComplaint = async (
    complaint: Complaint,
    changes: Partial<Complaint>,
    step: { kind: 'started' | 'resolved'; note: string | null },
    successMsg: string
  ): Promise<boolean> => {
    if (!currentOrgId) return false
    setComplaintBusyId(complaint.id)
    try {
      const myName = await getMyName()
      const { error } = await supabase
        .from('complaints')
        .update(step.kind === 'resolved' ? { ...changes, resolved_by_name: myName } : changes)
        .eq('id', complaint.id)
        .eq('org_id', currentOrgId)
      if (error) throw error
      const { error: historyError } = await supabase.from('complaint_followups').insert({
        org_id: currentOrgId,
        complaint_id: complaint.id,
        kind: step.kind,
        note: step.note,
        created_by_name: myName,
      })
      if (historyError) console.error('Error saving complaint history:', historyError)
      toast.success(successMsg)
      await loadTechnicianDetails()
      return true
    } catch (error) {
      console.error('Error updating complaint:', error)
      toast.error('Failed to update complaint')
      return false
    } finally {
      setComplaintBusyId(null)
    }
  }

  const handleStartComplaint = (complaint: Complaint) =>
    updateAssignedComplaint(complaint, { status: 'in_progress' }, { kind: 'started', note: null }, 'Marked in progress')

  const openResolveComplaint = (complaint: Complaint) => {
    setComplaintToResolve(complaint)
    setComplaintResolution('')
  }

  const handleResolveComplaint = async () => {
    if (!complaintToResolve) return
    const note = complaintResolution.trim() || null
    const ok = await updateAssignedComplaint(
      complaintToResolve,
      { status: 'resolved', resolved_at: new Date().toISOString(), resolution_note: note, next_followup_date: null },
      { kind: 'resolved', note },
      'Complaint resolved and moved to job history'
    )
    if (ok) setComplaintToResolve(null)
  }

  // ── Job actions ────────────────────────────────────────────────────────
  const openCompleteDialog = (job: JobWithCustomer) => {
    setJobToComplete(job)
    setFeedbackNotes('')
    clearSelectedPhoto()
    setUsedItems([])
    setItemInputName('')
    setItemInputQty('1')
    setItemInputPrice('')
    setShowSuggestions(false)
    setCustomerSigDataUrl(null)
    // always fetch fresh suggestions when dialog opens
    loadItemSuggestions()
    setCompleteDialogOpen(true)
  }

  const handleConfirmComplete = async () => {
    if (!currentOrgId || !jobToComplete || isCompleting) return
    setIsCompleting(true)
    try {
      const completionNotes = feedbackNotes.trim() || jobToComplete.notes
      let photoUrl: string | null = null

      if (selectedPhoto) {
        try {
          const compressedPhoto = await compressPhoto(selectedPhoto)
          const photoPath = `${currentOrgId}/${jobToComplete.id}-${Date.now()}.jpg`
          const { error: uploadError } = await supabase.storage
            .from('job-photos')
            .upload(photoPath, compressedPhoto, { contentType: 'image/jpeg', upsert: false })
          if (uploadError) throw uploadError
          photoUrl = supabase.storage.from('job-photos').getPublicUrl(photoPath).data.publicUrl
        } catch (photoError) {
          console.error('Error uploading job photo:', photoError)
          toast.warning('Job will be completed, but the photo failed to upload')
        }
      }

      // Save items_used as JSONB on the job row
      const itemsPayload = usedItems.map((i) => ({ name: i.name, qty: i.qty, price: i.price }))

      // Upload customer signature if provided
      let customerSignatureUrl: string | null = null
      if (customerSigDataUrl) {
        try {
          const sigBlob = await (await fetch(customerSigDataUrl)).blob()
          const sigPath = `${currentOrgId}/${jobToComplete.id}-sig-${Date.now()}.png`
          const { error: sigUploadError } = await supabase.storage
            .from('job-photos')
            .upload(sigPath, sigBlob, { contentType: 'image/png', upsert: false })
          if (!sigUploadError) {
            customerSignatureUrl = supabase.storage.from('job-photos').getPublicUrl(sigPath).data.publicUrl
          }
        } catch (sigErr) {
          console.error('Error uploading customer signature:', sigErr)
        }
      }

      const { error } = await supabase
        .from('technician_jobs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          notes: completionNotes,
          photo_url: photoUrl,
          items_used: itemsPayload,
          customer_signature_url: customerSignatureUrl,
        } as any)
        .eq('id', jobToComplete.id)
        .eq('org_id', currentOrgId)

      if (error) throw error

      if (jobToComplete.contract_id) {
        try {
          const today = new Date().toISOString().split('T')[0]
          const { data: contractData, error: contractFetchError } = await supabase
            .from('contracts')
            .select('*')
            .eq('id', jobToComplete.contract_id)
            .eq('org_id', currentOrgId)
            .single()
          if (contractFetchError) throw contractFetchError

          const { error: historyError } = await supabase.from('service_history').insert({
            contract_id: jobToComplete.contract_id,
            technician_id: technicianId,
            service_date: today,
            status: 'completed',
            notes: completionNotes || null,
            photo_url: photoUrl,
            org_id: currentOrgId,
            items_used: itemsPayload.length > 0 ? itemsPayload : null,
            customer_signature_url: customerSignatureUrl,
          } as any)
          if (historyError) throw historyError

          if (contractData?.frequency_days != null) {
            const nextServiceDate = calculateNextServiceDate(today, contractData.frequency_days)
            const { error: contractUpdateError } = await supabase
              .from('contracts')
              .update({
                start_date: today,
                next_service_date: nextServiceDate.toISOString().split('T')[0],
                status: 'active',
              })
              .eq('id', jobToComplete.contract_id)
              .eq('org_id', currentOrgId)
            if (contractUpdateError) throw contractUpdateError
          }
        } catch (linkError) {
          console.error('Error syncing linked service alert completion:', linkError)
          toast.warning('Job marked complete, but the linked service record may not be fully updated')
        }
      }

      toast.success('Job marked as complete!')
      setAllItemNames((previous) => {
        const namesByKey = new Map(previous.map((name) => [name.toLocaleLowerCase(), name]))
        for (const item of itemsPayload) {
          const name = item.name.trim()
          if (name) namesByKey.set(name.toLocaleLowerCase(), name)
        }
        return Array.from(namesByKey.values()).sort((a, b) => a.localeCompare(b))
      })
      setCompleteDialogOpen(false)
      setJobToComplete(null)
      setFeedbackNotes('')
      clearSelectedPhoto()
      setUsedItems([])
      setCustomerSigDataUrl(null)
      loadTechnicianDetails()
      loadItemSuggestions()
    } catch (error) {
      console.error('Error marking job complete:', error)
      toast.error('Failed to mark job as complete')
    } finally {
      setIsCompleting(false)
    }
  }

  const openDeleteDialog = (job: JobWithCustomer) => {
    setJobToDelete(job)
    setDeleteDialogOpen(true)
  }

  const handleConfirmDelete = async () => {
    if (!currentOrgId || !jobToDelete || deleting) return
    setDeleting(true)
    try {
      const { error } = await supabase
        .from('technician_jobs')
        .delete()
        .eq('id', jobToDelete.id)
        .eq('org_id', currentOrgId)
      if (error) throw error
      toast.success('Job deleted successfully')
      setAssignedJobs(assignedJobs.filter((job) => job.id !== jobToDelete.id))
      setDeleteDialogOpen(false)
      setJobToDelete(null)
    } catch (error) {
      console.error('Error deleting job:', error)
      toast.error('Failed to delete job')
    } finally {
      setDeleting(false)
    }
  }

  const openDeleteHistoryDialog = (item: HistoryDisplayItem) => {
    setHistoryToDelete(item)
    setDeleteHistoryDialogOpen(true)
  }

  const handleConfirmDeleteHistory = async () => {
    if (!currentOrgId || !historyToDelete || deletingHistory) return
    if (!(role === 'admin' || role === 'owner' || role === 'member')) return
    setDeletingHistory(true)
    try {
      if (historyToDelete.source === 'service_history') {
        // Entry comes from the service_history table
        const recordId = historyToDelete.id.replace(/^sh-/, '')
        const { error } = await supabase
          .from('service_history')
          .delete()
          .eq('id', recordId)
          .eq('org_id', currentOrgId)
        if (error) throw error
      } else if (historyToDelete.source === 'complaint') {
        // Entry comes from the complaints table
        const complaintId = historyToDelete.id.replace(/^cmp-/, '')
        const { error } = await supabase
          .from('complaints')
          .delete()
          .eq('id', complaintId)
          .eq('org_id', currentOrgId)
        if (error) throw error
      } else {
        // Entry comes from technician_jobs
        const jobId = historyToDelete.id.replace(/^job-/, '')
        const { error } = await supabase
          .from('technician_jobs')
          .delete()
          .eq('id', jobId)
          .eq('org_id', currentOrgId)
        if (error) throw error

        // A completed contract job also writes a matching service_history row that is
        // hidden in the list (deduped). Remove it too, otherwise it would reappear
        // as a "Service Record" right after this delete.
        if (historyToDelete.contractId && historyToDelete.completedDate) {
          const { error: shError } = await supabase
            .from('service_history')
            .delete()
            .eq('contract_id', historyToDelete.contractId)
            .eq('service_date', historyToDelete.completedDate)
            .eq('technician_id', technicianId)
            .eq('org_id', currentOrgId)
          if (shError) {
            console.error('Error deleting linked service record:', shError)
            toast.warning('Job deleted, but the linked service record could not be removed')
          }
        }
      }

      toast.success('History entry deleted')
      // Reload so any linked record removed above is reflected correctly
      await loadTechnicianDetails()
      if (selectedHistoryItem?.id === historyToDelete.id) {
        setHistoryDetailOpen(false)
        setSelectedHistoryItem(null)
      }
      setDeleteHistoryDialogOpen(false)
      setHistoryToDelete(null)
    } catch (error) {
      console.error('Error deleting history entry:', error)
      toast.error('Failed to delete history entry')
    } finally {
      setDeletingHistory(false)
    }
  }

  const sendWorkWhatsApp = async (jobId: string) => {
    try {
      if (!currentOrgId) return
      const { data: job, error: jobErr } = await supabase
        .from('technician_jobs')
        .select('*')
        .eq('id', jobId)
        .eq('org_id', currentOrgId)
        .single()
      if (jobErr || !job) { console.error('notify(work): job fetch failed', jobErr); return }

      let customerName = 'Customer'
      let customerPhone = ''
      if (job.customer_id) {
        const { data: customer, error: cErr } = await supabase
          .from('customers')
          .select('name, phone')
          .eq('id', job.customer_id)
          .eq('org_id', currentOrgId)
          .single()
        if (cErr) console.error('notify(work): customer fetch failed', cErr)
        customerName = customer?.name || 'Customer'
        customerPhone = customer?.phone || ''
      }

      const res = await fetch('/api/whatsapp/notify-technician', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateType: 'work',
          technicianId: job.technician_id,
          title: job.title,
          customerName,
          customerPhone,
          assignedDate: job.assigned_date,
          dueDate: job.due_date,
          notes: job.notes,
          orgId: currentOrgId,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        console.error('notify(work): API failed', res.status, err)
        toast.error('Could not send WhatsApp notification')
      }
    } catch (err) {
      console.error('notify(work): unexpected', err)
    }
  }

  const handleModalSuccess = async () => {
    await loadTechnicianDetails()
    setTimeout(async () => {
      if (!currentOrgId) return
      const { data: latestJob } = await supabase
        .from('technician_jobs')
        .select('id')
        .eq('technician_id', technicianId)
        .eq('org_id', currentOrgId)
        .order('created_at', { ascending: false })
        .limit(1)
        .single()
      if (latestJob?.id) await sendWorkWhatsApp(latestJob.id)
    }, 800)
  }

  const handleStatusSave = async () => {
    try {
      if (!currentOrgId || !technician) return
      const { error } = await supabase
        .from('technicians')
        .update({ status: statusValue })
        .eq('id', technicianId)
        .eq('org_id', currentOrgId)
      if (error) throw error
      toast.success('Status updated successfully')
      setStatusEditMode(false)
      setTechnician({ ...technician, status: statusValue })
    } catch (error) {
      console.error('Error updating status:', error)
      toast.error('Failed to update status')
      setStatusValue(technician?.status || '')
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────
  const getStatusDotColor = (status: string) => {
    switch (status) {
      case 'available': return 'bg-green-500'
      case 'busy': return 'bg-yellow-500'
      case 'on-leave': return 'bg-red-500'
      default: return 'bg-gray-400'
    }
  }

  const getSourceBadgeLabel = (source: HistoryDisplayItem['source']) => {
    switch (source) {
      case 'service_alert': return 'Service Alert'
      case 'service_history': return 'Service Record'
      case 'complaint': return 'Complaint'
      default: return 'Manual'
    }
  }

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'Fuel': return 'bg-orange-100 text-orange-800 border-orange-200'
      case 'Food': return 'bg-green-100 text-green-800 border-green-200'
      case 'Transport': return 'bg-blue-100 text-blue-800 border-blue-200'
      case 'Tools': return 'bg-purple-100 text-purple-800 border-purple-200'
      case 'Spare Parts': return 'bg-yellow-100 text-yellow-800 border-yellow-200'
      default: return 'bg-gray-100 text-gray-700 border-gray-200'
    }
  }

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)

  // A pending job is overdue when its due_date is strictly before today (local time).
  // due_date is expected to be YYYY-MM-DD; slicing to 10 chars makes string
  // comparison safe even if a full timestamp leaks in.
  const isJobOverdue = (dueDate: string | null | undefined) => {
    if (!dueDate) return false
    const now = new Date()
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    return dueDate.slice(0, 10) < todayStr
  }

  const filteredHistory = useMemo(() => {
    const now = new Date()
    const todayStr = toLocalYMD(now)
    // Week runs Monday to Sunday
    const dow = (now.getDay() + 6) % 7
    const weekStart = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow))
    const weekEnd = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow + 6))

    return jobHistory.filter((item) => {
      const d = item.completedDate
      if (!d) return false
      switch (historyPeriod) {
        case 'today': return d === todayStr
        case 'week': return d >= weekStart && d <= weekEnd
        case 'month': return !historyMonth || d.slice(0, 7) === historyMonth
        case 'day': return !historyDateFilter || d === historyDateFilter
        case 'custom':
          if (historyFrom && d < historyFrom) return false
          if (historyTo && d > historyTo) return false
          return true
        default: return true
      }
    })
  }, [jobHistory, historyPeriod, historyDateFilter, historyMonth, historyFrom, historyTo])

  const historyPeriodLabel = (() => {
    switch (historyPeriod) {
      case 'today': return 'today'
      case 'week': return 'this week'
      case 'month': return historyMonth ? `in ${formatMonthLabel(historyMonth)}` : 'this month'
      case 'day': return historyDateFilter ? `on ${historyDateFilter}` : 'on the selected day'
      case 'custom':
        if (historyFrom && historyTo) return `from ${historyFrom} to ${historyTo}`
        if (historyFrom) return `from ${historyFrom}`
        if (historyTo) return `up to ${historyTo}`
        return 'in the selected range'
    }
  })()

  const visibleHistory = useMemo(() => filteredHistory.slice(0, historyVisibleCount), [filteredHistory, historyVisibleCount])
  const hasMoreHistory = filteredHistory.length > historyVisibleCount

  const handleLoadMoreHistory = () => setHistoryVisibleCount((prev) => prev + HISTORY_PAGE_SIZE)
  const resetHistoryPaging = () => setHistoryVisibleCount(HISTORY_PAGE_SIZE)
  const resetHistoryFilter = () => {
    setHistoryPeriod('week')
    setHistoryDateFilter(toLocalYMD(new Date()))
    setHistoryMonth(toLocalYMD(new Date()).slice(0, 7))
    setHistoryFrom('')
    setHistoryTo('')
    resetHistoryPaging()
  }

  const isAdmin = role === 'admin' || role === 'owner'
  // Job history: visible to every role (technicians included).
  // Delete is allowed for members and admins only.
  const canDeleteHistory = role === 'admin' || role === 'owner' || role === 'member'

  // ── Privacy flag: only masks the PHONE. Everything else is always visible.
  const privacyOn = hideCustomerInfo

  // ── Guards ────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center py-12">
          <p className="text-muted-foreground">Loading technician details...</p>
        </div>
      </DashboardLayout>
    )
  }

  if (!technician) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center py-12">
          <p className="text-muted-foreground">Technician not found</p>
        </div>
      </DashboardLayout>
    )
  }

  const showBackButton = !(role === 'technician' && isOwnProfile)

  const historyFilterControls = (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={historyPeriod}
        onValueChange={(v) => { setHistoryPeriod(v as HistoryPeriod); resetHistoryPaging() }}
      >
        <SelectTrigger className="w-[160px] h-9">
          <CalendarIcon className="mr-2 size-3.5 text-muted-foreground shrink-0" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="today">Today</SelectItem>
          <SelectItem value="week">This Week</SelectItem>
          <SelectItem value="month">Monthly</SelectItem>
          <SelectItem value="day">Pick a Day</SelectItem>
          <SelectItem value="custom">Custom Range</SelectItem>
        </SelectContent>
      </Select>

      {historyPeriod === 'day' && (
        <Input
          type="date"
          value={historyDateFilter}
          onChange={(e) => { setHistoryDateFilter(e.target.value); resetHistoryPaging() }}
          className="h-9 w-[170px]"
        />
      )}

      {historyPeriod === 'month' && (
        <Input
          type="month"
          value={historyMonth}
          onChange={(e) => { setHistoryMonth(e.target.value); resetHistoryPaging() }}
          className="h-9 w-[170px]"
        />
      )}

      {historyPeriod === 'custom' && (
        <>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">From</span>
            <Input
              type="date"
              value={historyFrom}
              max={historyTo || undefined}
              onChange={(e) => { setHistoryFrom(e.target.value); resetHistoryPaging() }}
              className="h-9 w-[150px]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">To</span>
            <Input
              type="date"
              value={historyTo}
              min={historyFrom || undefined}
              onChange={(e) => { setHistoryTo(e.target.value); resetHistoryPaging() }}
              className="h-9 w-[150px]"
            />
          </div>
        </>
      )}

      {historyPeriod !== 'week' && (
        <Button variant="outline" size="sm" onClick={resetHistoryFilter} className="gap-1 h-9">
          <X className="size-3" />
          Reset
        </Button>
      )}
    </div>
  )

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">

        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            {showBackButton && (
              <Button variant="ghost" size="icon" onClick={() => router.push('/technicians')} className="size-9">
                <ArrowLeft className="size-4" />
                <span className="sr-only">Back to technicians</span>
              </Button>
            )}
            <div>
              <h1 className="text-2xl font-bold text-foreground">{technician.name}</h1>
              <p className="text-muted-foreground">Technician Details</p>
            </div>
          </div>
          {role === 'technician' && isOwnProfile && (
            <Button variant="outline" onClick={() => setScanDialogOpen(true)}>
              <ScanBarcode className="mr-2 size-4" />
              Scan Barcode
            </Button>
          )}
        </div>

        {/* ── Contact card ─────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10">
                <span className="text-lg font-semibold text-primary">{technician.name.charAt(0)}</span>
              </span>
              Contact Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center gap-3">
                <Phone className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground">Phone</p>
                  <p className="font-medium text-foreground">{technician.phone}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Wrench className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground">Specialization</p>
                  <p className="font-medium text-foreground">{technician.specialization}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="size-4 flex items-center justify-center">
                  <div className={`size-2 rounded-full ${getStatusDotColor(technician.status)}`} />
                </div>
                <div className="flex-1">
                  <p className="text-xs text-muted-foreground">Status</p>
                  {role === 'technician' && isOwnProfile ? (
                    statusEditMode ? (
                      <div className="flex gap-2 items-center mt-1">
                        <select
                          value={statusValue}
                          onChange={(e) => setStatusValue(e.target.value)}
                          className="px-2 py-1 border border-input rounded text-sm"
                        >
                          <option value="available">Available</option>
                          <option value="busy">Busy</option>
                          <option value="on-leave">On Leave</option>
                        </select>
                        <Button size="sm" onClick={handleStatusSave} className="gap-1">Save</Button>
                        <Button size="sm" variant="outline" onClick={() => { setStatusEditMode(false); setStatusValue(technician.status) }}>Cancel</Button>
                      </div>
                    ) : (
                      <div className="flex gap-2 items-center">
                        <p className="font-medium text-foreground capitalize">{technician.status.replace('-', ' ')}</p>
                        <Button size="sm" variant="outline" onClick={() => setStatusEditMode(true)}>Edit</Button>
                      </div>
                    )
                  ) : (
                    <p className="font-medium text-foreground capitalize">{technician.status.replace('-', ' ')}</p>
                  )}
                </div>
              </div>

              {role === 'technician' && isOwnProfile && (
                <div className="flex items-center gap-3">
                  <CalendarDays className="size-4 text-muted-foreground" />
                  <div>
                    <p className="text-xs text-muted-foreground">Attendance</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-1 h-8 gap-1.5 text-xs"
                      onClick={() => setAttendanceCalendarOpen(true)}
                    >
                      <CalendarDays className="size-3.5" />
                      Your Attendance
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* ═══════════════════════════════════════════════════════════════
            EXPENSES TRACKING SECTION — hidden for technicians
        ════════════════════════════════════════════════════════════════ */}
        {role !== 'technician' && (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Receipt className="size-4 text-muted-foreground shrink-0" />
                <h2 className="text-base font-semibold truncate">Expense Tracker</h2>
                {monthFilter !== 'all' && (
                  <Badge variant="outline" className="text-[10px] font-normal shrink-0">
                    {formatMonthLabel(monthFilter)}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-muted-foreground hidden sm:inline">Period:</span>
                <Select value={monthFilter} onValueChange={setMonthFilter}>
                  <SelectTrigger className="w-[170px] h-9">
                    <CalendarIcon className="mr-2 size-3.5 text-muted-foreground shrink-0" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Time</SelectItem>
                    {availableMonths.map((ym) => (
                      <SelectItem key={ym} value={ym}>{formatMonthLabel(ym)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="border-blue-200 bg-blue-50/50 dark:bg-blue-950/20 dark:border-blue-900">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400 mb-1">
                    <TrendingUp className="size-4" />
                    <p className="text-xs font-medium">Funds Given</p>
                  </div>
                  <p className="text-xl font-bold text-blue-800 dark:text-blue-300">{formatCurrency(totalFundsGiven)}</p>
                  <p className="text-xs text-blue-600/70 dark:text-blue-500 mt-0.5">{filteredFunds.length} transaction{filteredFunds.length !== 1 ? 's' : ''}</p>
                </CardContent>
              </Card>
              <Card className="border-emerald-200 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-900">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 mb-1">
                    <HandCoins className="size-4" />
                    <p className="text-xs font-medium">Collected</p>
                  </div>
                  <p className="text-xl font-bold text-emerald-800 dark:text-emerald-300">{formatCurrency(totalCollected)}</p>
                  <p className="text-xs text-emerald-600/70 dark:text-emerald-500 mt-0.5">
                    {filteredCollections.filter((c) => !c.received_at).length} pending
                  </p>
                </CardContent>
              </Card>
              <Card className="border-red-200 bg-red-50/50 dark:bg-red-950/20 dark:border-red-900">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-400 mb-1">
                    <TrendingDown className="size-4" />
                    <p className="text-xs font-medium">Total Spent</p>
                  </div>
                  <p className="text-xl font-bold text-red-800 dark:text-red-300">{formatCurrency(totalSpent)}</p>
                  <p className="text-xs text-red-600/70 dark:text-red-500 mt-0.5">{filteredExpenses.length} expense{filteredExpenses.length !== 1 ? 's' : ''}</p>
                </CardContent>
              </Card>
              <Card className={`${balance >= 0 ? 'border-green-200 bg-green-50/50 dark:bg-green-950/20 dark:border-green-900' : 'border-orange-200 bg-orange-50/50 dark:bg-orange-950/20 dark:border-orange-900'}`}>
                <CardContent className="p-4">
                  <div className={`flex items-center gap-2 mb-1 ${balance >= 0 ? 'text-green-700 dark:text-green-400' : 'text-orange-700 dark:text-orange-400'}`}>
                    <Wallet className="size-4" />
                    <p className="text-xs font-medium">Net Balance</p>
                  </div>
                  <p className={`text-xl font-bold ${balance >= 0 ? 'text-green-800 dark:text-green-300' : 'text-orange-800 dark:text-orange-300'}`}>
                    {formatCurrency(Math.abs(balance))}
                  </p>
                  <p className={`text-xs mt-0.5 ${balance >= 0 ? 'text-green-600/70 dark:text-green-500' : 'text-orange-600/70 dark:text-orange-500'}`}>
                    {balance >= 0 ? 'With technician' : 'Overspent'}
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card className="hidden md:block">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Receipt className="size-5" />
                    {monthFilter === 'all' ? 'All Transactions' : formatMonthLabel(monthFilter)}
                  </CardTitle>
                  <CardDescription>
                    Funds issued and expenses logged for this technician
                  </CardDescription>
                </div>
                <div className="flex gap-2 flex-wrap">
                  {isAdmin && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 border-blue-300 text-blue-700 hover:bg-blue-50"
                      onClick={() => { resetFundDialog(); setFundDialogOpen(true) }}
                    >
                      <IndianRupee className="size-4" />
                      Give Funds
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                      onClick={() => { resetCollectionDialog(); setCollectionDialogOpen(true) }}
                    >
                      <HandCoins className="size-4" />
                      Log Collection
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="gap-2"
                    onClick={() => { resetExpenseDialog(); setExpenseDialogOpen(true) }}
                  >
                    <Plus className="size-4" />
                    Add Expense
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {isAdmin && (
                  <div>
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Funds Issued</h3>
                    {funds.length === 0 ? (
                      <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                        No funds given to this technician yet
                      </div>
                    ) : filteredFunds.length === 0 ? (
                      <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                        No funds given in {formatMonthLabel(monthFilter)}
                      </div>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Amount</TableHead>
                            <TableHead>Notes</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredFunds.map((fund) => (
                            <TableRow key={fund.id}>
                              <TableCell className="text-sm">{new Date(fund.given_at).toLocaleDateString('en-IN')}</TableCell>
                              <TableCell>
                                <span className="font-semibold text-blue-700">{formatCurrency(fund.amount)}</span>
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">{fund.notes || '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                )}

                {isAdmin && (
                  <div>
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Customer Collections</h3>
                    {collections.length === 0 ? (
                      <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                        No collections recorded yet
                      </div>
                    ) : filteredCollections.length === 0 ? (
                      <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                        No collections in {formatMonthLabel(monthFilter)}
                      </div>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Amount</TableHead>
                            <TableHead>Mode</TableHead>
                            <TableHead>Notes</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredCollections.map((col) => (
                            <TableRow key={col.id} className={col.received_at ? 'opacity-60' : ''}>
                              <TableCell className="text-sm">{new Date(col.collected_date).toLocaleDateString('en-IN')}</TableCell>
                              <TableCell>
                                <span className={`font-semibold ${col.received_at ? 'text-muted-foreground line-through' : 'text-emerald-700'}`}>
                                  {formatCurrency(col.amount)}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-xs font-normal bg-emerald-50 text-emerald-800 border-emerald-200">
                                  {col.payment_mode}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">{col.notes || '—'}</TableCell>
                              <TableCell>
                                {col.received_at ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium">
                                    <CheckCircle2 className="size-3.5" />
                                    Received
                                  </span>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1.5 text-xs border-green-300 text-green-700 hover:bg-green-50"
                                    disabled={markingReceivedId === col.id}
                                    onClick={() => handleMarkReceived(col)}
                                  >
                                    {markingReceivedId === col.id
                                      ? <Loader2 className="size-3 animate-spin" />
                                      : <CheckCircle2 className="size-3.5" />}
                                    Mark Received
                                  </Button>
                                )}
                              </TableCell>
                              <TableCell>
                                {!col.received_at && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="text-red-600 hover:text-red-600 hover:bg-red-50"
                                    onClick={() => { setCollectionToDelete(col); setDeleteCollectionDialogOpen(true) }}
                                  >
                                    <Trash2 className="size-4" />
                                    <span className="sr-only">Delete collection</span>
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                )}

                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Expenses Logged</h3>
                  {loadingExpenses ? (
                    <div className="flex items-center justify-center py-6">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : expenses.length === 0 ? (
                    <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                      No expenses recorded yet
                    </div>
                  ) : filteredExpenses.length === 0 ? (
                    <div className="text-center py-6 text-muted-foreground border rounded-lg text-sm">
                      No expenses in {formatMonthLabel(monthFilter)}
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead>Amount</TableHead>
                          <TableHead>Receipt</TableHead>
                          {isAdmin && <TableHead />}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredExpenses.map((expense) => (
                          <TableRow key={expense.id}>
                            <TableCell className="text-sm">
                              {new Date(expense.expense_date).toLocaleDateString('en-IN')}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className={`text-xs font-normal ${getCategoryColor(expense.category)}`}>
                                {expense.category}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground max-w-xs truncate">
                              {expense.description || '—'}
                            </TableCell>
                            <TableCell>
                              <span className="font-semibold text-red-700">{formatCurrency(expense.amount)}</span>
                            </TableCell>
                            <TableCell>
                              {expense.receipt_url ? (
                                <button
                                  type="button"
                                  onClick={() => setReceiptModalUrl(expense.receipt_url)}
                                  className="block overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  aria-label="View receipt"
                                >
                                  <img
                                    src={expense.receipt_url}
                                    alt="Receipt"
                                    className="size-10 rounded-md object-cover border"
                                  />
                                </button>
                              ) : (
                                <span className="text-muted-foreground text-sm">—</span>
                              )}
                            </TableCell>
                            {isAdmin && (
                              <TableCell>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-red-600 hover:text-red-600 hover:bg-red-50"
                                  onClick={() => { setExpenseToDelete(expense); setDeleteExpenseDialogOpen(true) }}
                                >
                                  <Trash2 className="size-4" />
                                  <span className="sr-only">Delete expense</span>
                                </Button>
                              </TableCell>
                            )}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </CardContent>
            </Card>

            <div className="flex flex-col gap-3 md:hidden">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold flex items-center gap-1.5">
                    <Receipt className="size-4 text-muted-foreground" />
                    {monthFilter === 'all' ? 'All Transactions' : formatMonthLabel(monthFilter)}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {filteredExpenses.length} expense{filteredExpenses.length !== 1 ? 's' : ''} logged
                  </p>
                </div>
                <div className="flex gap-2">
                  {isAdmin && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                      onClick={() => { resetCollectionDialog(); setCollectionDialogOpen(true) }}
                    >
                      <HandCoins className="size-3.5" />
                      Collect
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1 border-blue-300 text-blue-700 hover:bg-blue-50"
                      onClick={() => { resetFundDialog(); setFundDialogOpen(true) }}
                    >
                      <IndianRupee className="size-3.5" />
                      Give
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="gap-1"
                    onClick={() => { resetExpenseDialog(); setExpenseDialogOpen(true) }}
                  >
                    <Plus className="size-3.5" />
                    Expense
                  </Button>
                </div>
              </div>

              {isAdmin && funds.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Funds Issued</p>
                  {filteredFunds.length === 0 ? (
                    <div className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
                      No funds in {formatMonthLabel(monthFilter)}
                    </div>
                  ) : (
                    <div className="rounded-lg border bg-card divide-y divide-border overflow-hidden">
                      {filteredFunds.map((fund) => (
                        <div key={fund.id} className="flex items-center gap-3 px-4 py-3">
                          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-blue-100">
                            <IndianRupee className="size-4 text-blue-600" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-blue-700">{formatCurrency(fund.amount)}</p>
                            <p className="text-xs text-muted-foreground">{new Date(fund.given_at).toLocaleDateString('en-IN')}</p>
                            {fund.notes && <p className="text-xs text-muted-foreground italic truncate">{fund.notes}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isAdmin && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Customer Collections</p>
                  {collections.length === 0 ? (
                    <div className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
                      No collections recorded yet
                    </div>
                  ) : filteredCollections.length === 0 ? (
                    <div className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
                      No collections in {formatMonthLabel(monthFilter)}
                    </div>
                  ) : (
                    <div className="rounded-lg border bg-card divide-y divide-border overflow-hidden">
                      {filteredCollections.map((col) => (
                        <div key={col.id} className={`flex items-start gap-3 px-4 py-3 ${col.received_at ? 'opacity-60' : ''}`}>
                          <div className={`flex size-8 shrink-0 items-center justify-center rounded-full mt-0.5 ${col.received_at ? 'bg-green-100' : 'bg-emerald-100'}`}>
                            {col.received_at
                              ? <CheckCircle2 className="size-4 text-green-600" />
                              : <HandCoins className="size-4 text-emerald-600" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className={`text-sm font-semibold ${col.received_at ? 'text-muted-foreground line-through' : 'text-emerald-700'}`}>
                                  {formatCurrency(col.amount)}
                                </p>
                                <p className="text-xs text-muted-foreground">{new Date(col.collected_date).toLocaleDateString('en-IN')}</p>
                              </div>
                              <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0 font-normal bg-emerald-50 text-emerald-800 border-emerald-200">
                                {col.payment_mode}
                              </Badge>
                            </div>
                            {col.notes && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{col.notes}</p>}
                            {col.received_at ? (
                              <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium mt-1">
                                <CheckCircle2 className="size-3" />
                                Received
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mt-2 h-7 gap-1.5 text-xs border-green-300 text-green-700 hover:bg-green-50"
                                disabled={markingReceivedId === col.id}
                                onClick={() => handleMarkReceived(col)}
                              >
                                {markingReceivedId === col.id
                                  ? <Loader2 className="size-3 animate-spin" />
                                  : <CheckCircle2 className="size-3.5" />}
                                Mark Received
                              </Button>
                            )}
                          </div>
                          {!col.received_at && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-500 hover:text-red-600 hover:bg-red-50 shrink-0 -mr-2"
                              onClick={() => { setCollectionToDelete(col); setDeleteCollectionDialogOpen(true) }}
                            >
                              <Trash2 className="size-4" />
                              <span className="sr-only">Delete</span>
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Expenses</p>
                {loadingExpenses ? (
                  <div className="flex items-center justify-center py-6">
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  </div>
                ) : expenses.length === 0 ? (
                  <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                    No expenses recorded yet
                  </div>
                ) : filteredExpenses.length === 0 ? (
                  <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                    No expenses in {formatMonthLabel(monthFilter)}
                  </div>
                ) : (
                  <div className="rounded-lg border bg-card divide-y divide-border overflow-hidden">
                    {filteredExpenses.map((expense) => (
                      <div key={expense.id} className="flex items-start gap-3 px-4 py-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-red-100 mt-0.5">
                          <TrendingDown className="size-4 text-red-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-red-700">{formatCurrency(expense.amount)}</p>
                              <p className="text-xs text-muted-foreground">{new Date(expense.expense_date).toLocaleDateString('en-IN')}</p>
                            </div>
                            <Badge variant="outline" className={`shrink-0 text-[10px] px-1.5 py-0 font-normal ${getCategoryColor(expense.category)}`}>
                              {expense.category}
                            </Badge>
                          </div>
                          {expense.description && (
                            <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{expense.description}</p>
                          )}
                          {expense.receipt_url && (
                            <button
                              type="button"
                              onClick={() => setReceiptModalUrl(expense.receipt_url)}
                              className="mt-2 flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                            >
                              <ImageIcon className="size-3" />
                              View Receipt
                            </button>
                          )}
                        </div>
                        {isAdmin && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-500 hover:text-red-600 hover:bg-red-50 shrink-0 -mr-2"
                            onClick={() => { setExpenseToDelete(expense); setDeleteExpenseDialogOpen(true) }}
                          >
                            <Trash2 className="size-4" />
                            <span className="sr-only">Delete</span>
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            JOBS SECTION
        ════════════════════════════════════════════════════════════════ */}

        <Card className="hidden md:block">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Wrench className="size-5" />
                Assigned Jobs
              </CardTitle>
              <CardDescription>
                {assignedJobs.length} job{assignedJobs.length !== 1 ? 's' : ''} assigned to this technician
                {assignedComplaints.length > 0 && (
                  <> · {assignedComplaints.length} complaint{assignedComplaints.length !== 1 ? 's' : ''}</>
                )}
              </CardDescription>
            </div>
            {role !== 'technician' && (
              <Button onClick={() => setModalOpen(true)} size="sm" className="gap-2">
                <Plus className="size-4" />
                Add Job
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {assignedJobs.length === 0 && assignedComplaints.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">No jobs assigned to this technician</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Job Title</TableHead>
                      <TableHead>Assigned Date</TableHead>
                      <TableHead>Due Date</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Notes</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assignedJobs.map((job) => (
                      <TableRow key={job.id}>
                        <TableCell className="font-medium">{job.title}</TableCell>
                        <TableCell>{job.assigned_date}</TableCell>
                        <TableCell>
                          {job.due_date ? (
                            <span className={isJobOverdue(job.due_date) ? 'text-red-600 font-medium' : ''}>
                              {job.due_date}
                            </span>
                          ) : '—'}
                        </TableCell>
                        <TableCell>{job.customerName || '—'}</TableCell>
                        <TableCell>
                          <span className="text-sm text-muted-foreground line-clamp-2">{job.notes || '—'}</span>
                        </TableCell>
                        <TableCell>
                          {isJobOverdue(job.due_date) ? (
                            <Badge className="bg-red-100 text-red-800 border-red-200">Overdue</Badge>
                          ) : (
                            <Badge className="bg-blue-100 text-blue-800 border-blue-200">Pending</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="outline" className="gap-2" onClick={() => openCompleteDialog(job)}>
                              <CheckCircle2 className="size-4" />
                              Complete
                            </Button>
                            {job.customer_id && (
                              <Button size="sm" variant="outline" onClick={() => job.customer_id && openCustomerInfo(job.customer_id)}>
                                View
                              </Button>
                            )}
                            {role !== 'technician' && (
                              <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-600" onClick={() => openDeleteDialog(job)}>
                                <Trash2 className="size-4" />
                                <span className="sr-only">Delete job</span>
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                    {assignedComplaints.map((c) => {
                      const status = complaintDisplayStatus(c)
                      const busy = complaintBusyId === c.id
                      return (
                        <TableRow key={`cmp-${c.id}`}>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="shrink-0 border-amber-200 bg-amber-50 text-amber-800">Complaint</Badge>
                              <span className="line-clamp-2">{c.problem_note}</span>
                            </div>
                          </TableCell>
                          <TableCell>{c.assigned_at ? toLocalYMD(new Date(c.assigned_at)) : c.complaint_date}</TableCell>
                          <TableCell>—</TableCell>
                          <TableCell>{c.customer_name}</TableCell>
                          <TableCell>
                            <span className="text-sm text-muted-foreground line-clamp-2">
                              {[c.contact_name, c.customer_phone].filter(Boolean).join(' · ') || '—'}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={COMPLAINT_STATUS_CLASSES[status]}>{COMPLAINT_STATUS_LABELS[status]}</Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              {c.status === 'assigned' && (
                                <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={() => handleStartComplaint(c)}>
                                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                                  Start
                                </Button>
                              )}
                              <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={() => openResolveComplaint(c)}>
                                <CheckCircle2 className="size-4" />
                                Resolve
                              </Button>
                              {c.customer_id && (
                                <Button size="sm" variant="outline" onClick={() => c.customer_id && openCustomerInfo(c.customer_id)}>
                                  View
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-3 md:hidden">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-1.5">
                <Wrench className="size-4 text-muted-foreground" />
                Assigned Jobs
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                {assignedJobs.length} job{assignedJobs.length !== 1 ? 's' : ''} assigned
                {assignedJobs.filter((j) => isJobOverdue(j.due_date)).length > 0 && (
                  <> · <span className="text-red-600 font-medium">{assignedJobs.filter((j) => isJobOverdue(j.due_date)).length} overdue</span></>
                )}
                {assignedComplaints.length > 0 && (
                  <> · {assignedComplaints.length} complaint{assignedComplaints.length !== 1 ? 's' : ''}</>
                )}
              </p>
            </div>
            {role !== 'technician' && (
              <Button onClick={() => setModalOpen(true)} size="sm" className="gap-1">
                <Plus className="size-3.5" />
                Add Job
              </Button>
            )}
          </div>

          {assignedJobs.length === 0 && assignedComplaints.length === 0 && (
            <div className="text-center py-8 text-muted-foreground">No jobs assigned to this technician</div>
          )}
          {assignedComplaints.map((c) => {
            const status = complaintDisplayStatus(c)
            const busy = complaintBusyId === c.id
            return (
              <Card key={`cmp-${c.id}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-amber-100">
                        <MessageSquareWarning className="size-5 text-amber-700" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="truncate text-sm font-semibold">Complaint · {c.customer_name}</CardTitle>
                        <CardDescription className="mt-0.5 truncate text-xs">
                          {[c.contact_name, c.customer_phone].filter(Boolean).join(' · ') || 'No contact'}
                        </CardDescription>
                      </div>
                    </div>
                    <Badge variant="outline" className={`shrink-0 ${COMPLAINT_STATUS_CLASSES[status]}`}>{COMPLAINT_STATUS_LABELS[status]}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <div><p className="text-xs text-muted-foreground">Complaint Date</p><p className="text-sm font-medium">{c.complaint_date}</p></div>
                    <div><p className="text-xs text-muted-foreground">Assigned Date</p><p className="text-sm font-medium">{c.assigned_at ? toLocalYMD(new Date(c.assigned_at)) : '—'}</p></div>
                    <div className="col-span-2"><p className="text-xs text-muted-foreground">Problem</p><p className="text-sm font-medium line-clamp-3">{c.problem_note}</p></div>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-border pt-2">
                    {c.status === 'assigned' && (
                      <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={() => handleStartComplaint(c)}>
                        {busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                        Start
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={() => openResolveComplaint(c)}>
                      <CheckCircle2 className="size-4" />
                      Resolve
                    </Button>
                    {c.customer_id && (
                      <Button size="sm" variant="outline" onClick={() => c.customer_id && openCustomerInfo(c.customer_id)}>View</Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
          {assignedJobs.length > 0 && (
            assignedJobs.map((job) => (
              <Card key={job.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                        <Wrench className="size-5 text-primary" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="truncate text-sm font-semibold">{job.title}</CardTitle>
                        <CardDescription className="mt-0.5 truncate text-xs">{job.customerName || 'No customer'}</CardDescription>
                      </div>
                    </div>
                    {isJobOverdue(job.due_date) ? (
                      <Badge className="shrink-0 bg-red-100 text-red-800 border-red-200">Overdue</Badge>
                    ) : (
                      <Badge className="shrink-0 bg-blue-100 text-blue-800 border-blue-200">Pending</Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <div><p className="text-xs text-muted-foreground">Assigned Date</p><p className="text-sm font-medium">{job.assigned_date}</p></div>
                    <div><p className="text-xs text-muted-foreground">Due Date</p><p className={`text-sm font-medium ${isJobOverdue(job.due_date) ? 'text-red-600' : ''}`}>{job.due_date || '—'}</p></div>
                    <div className="col-span-2"><p className="text-xs text-muted-foreground">Notes</p><p className="text-sm font-medium line-clamp-2">{job.notes || '—'}</p></div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" className="gap-2" onClick={() => openCompleteDialog(job)}><CheckCircle2 className="size-4" />Complete</Button>
                      {job.customer_id && <Button size="sm" variant="outline" onClick={() => job.customer_id && openCustomerInfo(job.customer_id)}>View</Button>}
                      {role !== 'technician' && <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-600" onClick={() => openDeleteDialog(job)}><Trash2 className="size-4" /><span className="sr-only">Delete job</span></Button>}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>

        {(
        <Card className="hidden md:block">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5" />
              Job History
            </CardTitle>
            <CardDescription>
              {filteredHistory.length} completed job{filteredHistory.length !== 1 ? 's' : ''}
              {` ${historyPeriodLabel}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-4">{historyFilterControls}</div>

            {filteredHistory.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                {`No completed jobs ${historyPeriodLabel}. Try another period from the filter.`}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Completed Date</TableHead>
                        <TableHead>Job Title</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead>Notes</TableHead>
                        <TableHead>Items Used</TableHead>
                        <TableHead>Image</TableHead>
                        {canDeleteHistory && <TableHead />}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleHistory.map((job) => (
                        <TableRow
                          key={job.id}
                          className="cursor-pointer hover:bg-muted/50 transition-colors"
                          onClick={() => { setSelectedHistoryItem(job); setHistoryDetailOpen(true) }}
                        >
                          <TableCell>{job.completedDate || '—'}</TableCell>
                          <TableCell className="font-medium">{job.title}</TableCell>
                          <TableCell>{job.customerName || '—'}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs font-normal">{getSourceBadgeLabel(job.source)}</Badge>
                          </TableCell>
                          <TableCell>
                            <span className="text-sm text-muted-foreground line-clamp-2">{job.notes || '—'}</span>
                          </TableCell>
                          <TableCell>
                            {job.items && job.items.length > 0 ? (
                              <div className="flex flex-col gap-1">
                                {job.items.map((item, i) => (
                                  <span key={i} className="inline-flex items-center gap-1 text-xs bg-muted rounded px-1.5 py-0.5 w-fit">
                                    <PackageOpen className="size-2.5 text-muted-foreground shrink-0" />
                                    <span className="font-medium">{item.name}</span>
                                    <span className="text-muted-foreground">×{item.qty}</span>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-muted-foreground text-sm">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {job.photoUrl ? (
                              <button type="button" onClick={() => setPhotoModalUrl(job.photoUrl)} className="block overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`View photo for ${job.title}`}>
                                <img src={job.photoUrl} alt="Completed work" className="size-10 rounded-md object-cover" />
                              </button>
                            ) : '—'}
                          </TableCell>
                          {canDeleteHistory && (
                            <TableCell>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-red-600 hover:text-red-600 hover:bg-red-50"
                                onClick={(e) => { e.stopPropagation(); openDeleteHistoryDialog(job) }}
                              >
                                <Trash2 className="size-4" />
                                <span className="sr-only">Delete history entry</span>
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {hasMoreHistory && (
                  <div className="flex justify-center mt-4">
                    <Button variant="outline" size="sm" onClick={handleLoadMoreHistory}>
                      View More ({filteredHistory.length - historyVisibleCount} remaining)
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
        )}

        {(
        <div className="flex flex-col gap-3 md:hidden">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="size-4 text-muted-foreground" />
              Job History
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {filteredHistory.length} completed job{filteredHistory.length !== 1 ? 's' : ''}
              {` ${historyPeriodLabel}`}
            </p>
          </div>

          {historyFilterControls}

          {filteredHistory.length === 0 ? (
            <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
              {`No completed jobs ${historyPeriodLabel}. Try another period from the filter.`}
            </div>
          ) : (
            <>
              <div className="rounded-lg border bg-card divide-y divide-border overflow-hidden">
                {visibleHistory.map((job) => (
                  <div key={job.id} className="flex items-start gap-3 px-4 py-3 cursor-pointer hover:bg-muted/30 active:bg-muted/50 transition-colors" onClick={() => { setSelectedHistoryItem(job); setHistoryDetailOpen(true) }}>
                    <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted mt-0.5">
                      <CheckCircle2 className="size-3 text-muted-foreground" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium leading-snug break-words">{job.title}</p>
                        <div className="flex items-center gap-1 shrink-0">
                          <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0 font-normal">{getSourceBadgeLabel(job.source)}</Badge>
                          {canDeleteHistory && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-500 hover:text-red-600 hover:bg-red-50"
                              onClick={(e) => { e.stopPropagation(); openDeleteHistoryDialog(job) }}
                            >
                              <Trash2 className="size-3.5" />
                              <span className="sr-only">Delete history entry</span>
                            </Button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-xs text-muted-foreground">
                        <span>{job.completedDate || '—'}</span>
                        {job.customerName && (
                          <>
                            <span className="opacity-40">•</span>
                            <span className="truncate">{job.customerName}</span>
                          </>
                        )}
                      </div>
                      {job.notes && <p className="text-xs text-muted-foreground mt-1 line-clamp-2 italic">{job.notes}</p>}
                      {job.items && job.items.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {job.items.map((item, i) => (
                            <span key={i} className="inline-flex items-center gap-1 text-xs bg-muted rounded px-1.5 py-0.5">
                              <PackageOpen className="size-2.5 text-muted-foreground shrink-0" />
                              <span className="font-medium">{item.name}</span>
                              <span className="text-muted-foreground">×{item.qty}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {job.photoUrl && (
                        <button type="button" onClick={() => setPhotoModalUrl(job.photoUrl)} className="mt-2 block overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`View photo for ${job.title}`}>
                          <img src={job.photoUrl} alt={`Photo for ${job.title}`} className="h-16 w-16 rounded-md object-cover" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {hasMoreHistory && (
                <div className="flex justify-center mt-1">
                  <Button variant="outline" size="sm" onClick={handleLoadMoreHistory}>
                    View More ({filteredHistory.length - historyVisibleCount} remaining)
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        )}

        {/* ─── FAB for Attendance Scanning ─────────────────────────────── */}
        {role === 'technician' && isOwnProfile && (
          <div className="fixed z-50 right-4 bottom-[84px] md:right-6 md:bottom-6">
            <Button
              size="icon"
              onClick={() => setAttendanceScannerOpen(true)}
              className="size-14 rounded-full shadow-xl bg-primary hover:bg-primary/90 text-primary-foreground active:scale-95 transition-all"
            >
              <Camera className="size-6" />
              <span className="sr-only">Mark Attendance</span>
            </Button>
          </div>
        )}

        {/* ─── Modals ────────────────────────────────────────────────────── */}

        <Dialog open={attendanceCalendarOpen} onOpenChange={setAttendanceCalendarOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CalendarDays className="size-5 text-primary" />
                My Attendance
              </DialogTitle>
            </DialogHeader>
            <div className="py-2">
              <TechnicianAttendanceCalendar technicianId={technicianId} />
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={attendanceScannerOpen} onOpenChange={setAttendanceScannerOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <QrCode className="size-5 text-orange-600" />
                Mark Attendance
              </DialogTitle>
            </DialogHeader>
            <div className="py-2">
              <TechnicianAttendanceScanner technicianId={technicianId} />
            </div>
          </DialogContent>
        </Dialog>

        {user && currentOrgId && (
          <AddTechnicianJobModal
            open={modalOpen}
            onOpenChange={setModalOpen}
            onSuccess={handleModalSuccess}
            technicianId={technicianId}
            orgId={currentOrgId}
            userId={user.id}
          />
        )}

        {/* ══════════════════════════════════════════════════════════════
            CUSTOMER INFO DIALOG
            Only the PHONE is masked when privacy is ON.
            Call button lives in the footer next to Close.
        ═══════════════════════════════════════════════════════════════ */}
        <Dialog open={customerInfoOpen} onOpenChange={setCustomerInfoOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Phone className="size-5 text-primary" />
                Customer Details
              </DialogTitle>
            </DialogHeader>
            {customerInfoLoading || !customerInfo ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <div className="space-y-4">

                {/* ── Avatar + name (always visible) ── */}
                <div className="flex items-center gap-3 pb-2 border-b border-border">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10">
                    <span className="text-base font-semibold text-primary">
                      {customerInfo.name.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <p className="text-lg font-semibold text-foreground">
                    {customerInfo.name}
                  </p>
                </div>

                {/* ── Phone (masked when privacyOn) ── */}
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                    <Phone className="size-3.5 text-muted-foreground" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Phone</p>
                    {privacyOn ? (
                      <div className="mt-1 flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-medium text-foreground tracking-wider">
                          {maskPhone(customerInfo.phone || '')}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                          <EyeOff className="size-3" />
                          Hidden
                        </span>
                      </div>
                    ) : (
                      <a
                        href={`tel:${customerInfo.phone}`}
                        className="font-medium text-primary hover:underline text-sm"
                      >
                        {customerInfo.phone}
                      </a>
                    )}
                  </div>
                </div>

                {/* ── Address (always visible) ── */}
                {customerInfo.address && (
                  <div className="flex items-start gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <MapPin className="size-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Address</p>
                      <p className="font-medium text-foreground text-sm whitespace-pre-wrap">{customerInfo.address}</p>
                    </div>
                  </div>
                )}

                {/* ── Brand + Machine Name (always visible, if present) ── */}
                {((customerInfo as any).brand || (customerInfo as any).machine_name) && (
                  <div className="grid grid-cols-2 gap-3">
                    {(customerInfo as any).brand && (
                      <div className="flex items-start gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                          <Tag className="size-3.5 text-muted-foreground" />
                        </div>
                        <div>
                          <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Brand</p>
                          <p className="font-medium text-foreground text-sm">{(customerInfo as any).brand}</p>
                        </div>
                      </div>
                    )}
                    {(customerInfo as any).machine_name && (
                      <div className="flex items-start gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                          <Cpu className="size-3.5 text-muted-foreground" />
                        </div>
                        <div>
                          <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Machine Name</p>
                          <p className="font-medium text-foreground text-sm">{(customerInfo as any).machine_name}</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ── Notes (always visible) ── */}
                {customerInfo.notes && (
                  <div className="flex items-start gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <StickyNote className="size-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Notes</p>
                      <p className="font-medium text-foreground text-sm whitespace-pre-wrap">{customerInfo.notes}</p>
                    </div>
                  </div>
                )}

                {/* ── Phone-hidden notice ── */}
                {privacyOn && (
                  <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5">
                    <EyeOff className="size-3.5 shrink-0 text-muted-foreground" />
                    <p className="text-xs text-muted-foreground">
                      Phone number is hidden by your admin.
                    </p>
                  </div>
                )}

                {/* ── Footer: Call Customer + Close, same size ── */}
                <div className="flex justify-end gap-2 pt-2">
                  {privacyOn && (
                    <Button asChild className="gap-2">
                      <a
                        href={`tel:${customerInfo.phone}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Phone className="size-4" />
                        Call Customer
                      </a>
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setCustomerInfoOpen(false)}>Close</Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Give Funds dialog */}
        <Dialog open={fundDialogOpen} onOpenChange={setFundDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <IndianRupee className="size-5 text-blue-600" />
                Give Funds to {technician.name}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="fund-amount">Amount (₹) <span className="text-red-500">*</span></Label>
                <Input
                  id="fund-amount"
                  type="number"
                  placeholder="e.g. 500"
                  min="1"
                  step="1"
                  value={fundAmount}
                  onChange={(e) => setFundAmount(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fund-notes">Notes (optional)</Label>
                <Textarea
                  id="fund-notes"
                  placeholder="e.g. Travel advance for site visit..."
                  value={fundNotes}
                  onChange={(e) => setFundNotes(e.target.value)}
                  className="min-h-20 resize-none"
                  rows={3}
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { setFundDialogOpen(false); resetFundDialog() }}>Cancel</Button>
                <Button onClick={handleGiveFunds} disabled={isSubmittingFund} className="gap-2 bg-blue-600 hover:bg-blue-700">
                  {isSubmittingFund ? <Loader2 className="size-4 animate-spin" /> : <IndianRupee className="size-4" />}
                  {isSubmittingFund ? 'Saving...' : 'Give Funds'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Add Expense dialog */}
        <Dialog open={expenseDialogOpen} onOpenChange={setExpenseDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Receipt className="size-5 text-red-600" />
                Add Expense
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="expense-amount">Amount (₹) <span className="text-red-500">*</span></Label>
                  <Input
                    id="expense-amount"
                    type="number"
                    placeholder="e.g. 200"
                    min="1"
                    step="1"
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="expense-date">Date <span className="text-red-500">*</span></Label>
                  <Input
                    id="expense-date"
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="expense-category">Category <span className="text-red-500">*</span></Label>
                <Select value={expenseCategory} onValueChange={setExpenseCategory}>
                  <SelectTrigger id="expense-category">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="expense-description">Description</Label>
                <Textarea
                  id="expense-description"
                  placeholder="e.g. Petrol for site visit to customer location..."
                  value={expenseDescription}
                  onChange={(e) => setExpenseDescription(e.target.value)}
                  className="min-h-20 resize-none"
                  rows={3}
                />
              </div>

              <div className="space-y-2">
                <Label>Receipt Photo (optional)</Label>
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleReceiptChange}
                  className="sr-only"
                />
                {expenseReceiptPreview ? (
                  <div className="relative overflow-hidden rounded-lg border border-border">
                    <img src={expenseReceiptPreview} alt="Receipt preview" className="max-h-48 w-full object-cover" />
                    <Button type="button" variant="secondary" size="sm" onClick={clearReceipt} className="absolute right-2 top-2">
                      Remove
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => receiptInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-input px-4 py-6 text-center text-muted-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Camera className="size-6" />
                    <span className="text-sm">Tap to capture or upload receipt</span>
                  </button>
                )}
              </div>

              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { setExpenseDialogOpen(false); resetExpenseDialog() }}>Cancel</Button>
                <Button onClick={handleAddExpense} disabled={isSubmittingExpense} className="gap-2">
                  {isSubmittingExpense ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                  {isSubmittingExpense ? 'Saving...' : 'Add Expense'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Resolve an assigned complaint: it then moves to Job History */}
        <Dialog
          open={!!complaintToResolve}
          onOpenChange={(open) => { if (!open && !complaintBusyId) setComplaintToResolve(null) }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Resolve complaint</DialogTitle>
            </DialogHeader>
            {complaintToResolve && (
              <div className="space-y-4">
                <div className="rounded-md border bg-muted/40 p-3 text-sm">
                  <p className="font-medium">{complaintToResolve.customer_name}</p>
                  <p className="mt-1 text-muted-foreground line-clamp-3">{complaintToResolve.problem_note}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tech-complaint-resolution">What was done (optional)</Label>
                  <Textarea
                    id="tech-complaint-resolution"
                    value={complaintResolution}
                    onChange={(e) => setComplaintResolution(e.target.value)}
                    placeholder="e.g. Changed the filter, checked TDS"
                    rows={3}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={!!complaintBusyId} onClick={() => setComplaintToResolve(null)}>
                    Cancel
                  </Button>
                  <Button disabled={!!complaintBusyId} onClick={handleResolveComplaint}>
                    {complaintBusyId && <Loader2 className="mr-2 size-4 animate-spin" />}
                    Mark resolved
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Complete Job dialog – redesigned with price, signature, mobile-friendly */}
        <Dialog open={completeDialogOpen} onOpenChange={(open) => {
          if (!open) {
            setCompleteDialogOpen(false)
            setJobToComplete(null)
            setFeedbackNotes('')
            clearSelectedPhoto()
            setUsedItems([])
            setItemInputName('')
            setItemInputQty('1')
            setItemInputPrice('')
            setCustomerSigDataUrl(null)
          }
        }}>
          <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto p-0">
            {/* Sticky header */}
            <div className="sticky top-0 z-10 bg-background border-b border-border px-6 py-4">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base">
                  <CheckCircle2 className="size-5 text-green-600 shrink-0" />
                  Complete Job
                </DialogTitle>
                {jobToComplete && (
                  <p className="text-sm text-muted-foreground truncate mt-0.5">{jobToComplete.title}</p>
                )}
              </DialogHeader>
            </div>

            <div className="px-6 py-5 space-y-6">

              {/* ── Completion Notes ── */}
              <div className="space-y-2">
                <Label className="text-sm font-medium">Completion Notes</Label>
                <Textarea
                  placeholder="Describe what was done, issues found, parts replaced..."
                  value={feedbackNotes}
                  onChange={(e) => setFeedbackNotes(e.target.value)}
                  className="min-h-[80px] resize-none text-sm"
                />
              </div>

              {/* ── Items / Parts Used ── */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <PackageOpen className="size-4 text-muted-foreground" />
                  <Label className="text-sm font-medium">Items / Parts Used</Label>
                  {usedItems.length > 0 && (
                    <span className="ml-auto text-xs font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">
                      {usedItems.length}
                    </span>
                  )}
                </div>

                {/* Added items list */}
                {usedItems.length > 0 && (
                  <div className="rounded-xl border border-border divide-y divide-border overflow-hidden">
                    {usedItems.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2.5 px-3 py-2.5 bg-muted/20">
                        <PackageOpen className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="flex-1 text-sm font-medium truncate">{item.name}</span>
                        <span className="text-xs text-muted-foreground shrink-0 tabular-nums">×{item.qty}</span>
                        {item.price !== undefined && item.price > 0 ? (
                          <span className="text-xs font-semibold text-foreground shrink-0 tabular-nums min-w-[52px] text-right">
                            ₹{(item.price * item.qty).toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="min-w-[52px]" />
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveUsedItem(idx)}
                          className="shrink-0 rounded-md p-0.5 text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors"
                          aria-label={`Remove ${item.name}`}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                    {/* Total row */}
                    {itemsTotal > 0 && (
                      <div className="flex items-center justify-between px-3 py-2.5 bg-muted/50">
                        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Total</span>
                        <span className="text-sm font-bold text-foreground tabular-nums">
                          ₹{itemsTotal.toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Add item inputs – stacked for mobile */}
                <div className="flex flex-col gap-2">
                  {/* Row 1: item name with autocomplete */}
                  <div className="relative">
                    <Input
                      ref={itemNameInputRef}
                      placeholder="Item name (e.g. Filter, Oil seal, Capacitor)"
                      value={itemInputName}
                      onChange={(e) => { setItemInputName(e.target.value); setShowSuggestions(true) }}
                      onFocus={() => setShowSuggestions(true)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); handleAddUsedItem() }
                        if (e.key === 'Escape') setShowSuggestions(false)
                      }}
                      className="text-sm"
                      autoComplete="off"
                    />
                    {showSuggestions && filteredSuggestions.length > 0 && (
                      <div
                        ref={suggestionsRef}
                        className="absolute z-50 top-full mt-1 left-0 right-0 rounded-lg border border-border bg-popover shadow-lg overflow-hidden"
                      >
                        {filteredSuggestions.map((name) => (
                          <button
                            key={name}
                            type="button"
                            className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left hover:bg-accent hover:text-accent-foreground transition-colors"
                            onMouseDown={(e) => { e.preventDefault(); handleSelectSuggestion(name) }}
                          >
                            <PackageOpen className="size-3 text-muted-foreground shrink-0" />
                            {name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Row 2: qty + price + add */}
                  <div className="flex gap-2">
                    <Input
                      id="item-qty-input"
                      type="number"
                      min="0.01"
                      step="1"
                      placeholder="Qty"
                      value={itemInputQty}
                      onChange={(e) => setItemInputQty(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddUsedItem() } }}
                      className="w-[72px] text-sm text-center shrink-0"
                    />
                    <div className="relative flex-1 min-w-0">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground select-none">₹</span>
                      <Input
                        id="item-price-input"
                        type="number"
                        min="0"
                        step="1"
                        placeholder="Unit price"
                        value={itemInputPrice}
                        onChange={(e) => setItemInputPrice(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddUsedItem() } }}
                        className="pl-7 text-sm"
                      />
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1 shrink-0 h-9"
                      onClick={handleAddUsedItem}
                    >
                      <Plus className="size-3.5" />
                      Add
                    </Button>
                  </div>
                </div>

                {allItemNames.length === 0 && usedItems.length === 0 && (
                  <p className="text-xs text-muted-foreground/70">
                    Items you add will appear as suggestions next time.
                  </p>
                )}
              </div>

              {/* ── Customer Signature ── */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Pen className="size-4 text-muted-foreground" />
                  <Label className="text-sm font-medium">Customer Signature</Label>
                  <span className="text-xs text-muted-foreground">(optional)</span>
                </div>
                <SignaturePad
                  ref={customerSigRef}
                  label="Customer"
                  onChange={setCustomerSigDataUrl}
                />
              </div>

              {/* ── Work Photo ── */}
              <div className="space-y-2">
                <Label className="text-sm font-medium">Work Photo <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <input ref={photoInputRef} type="file" accept="image/*" capture="environment" onChange={handlePhotoChange} className="sr-only" />
                {photoPreviewUrl ? (
                  <div className="relative overflow-hidden rounded-xl border border-border">
                    <img src={photoPreviewUrl} alt="Selected completed work" className="max-h-40 w-full object-cover" />
                    <Button type="button" variant="secondary" size="sm" onClick={clearSelectedPhoto} className="absolute right-2 top-2 h-7 text-xs">
                      Remove
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input px-4 py-5 text-center text-muted-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Camera className="size-6" />
                    <span className="text-sm">Tap to add a photo of the completed work</span>
                  </button>
                )}
              </div>

            </div>

            {/* Sticky footer */}
            <div className="sticky bottom-0 bg-background border-t border-border px-6 py-4 flex gap-2 justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCompleteDialogOpen(false)
                  setJobToComplete(null)
                  setFeedbackNotes('')
                  clearSelectedPhoto()
                  setUsedItems([])
                  setItemInputName('')
                  setItemInputQty('1')
                  setItemInputPrice('')
                  setCustomerSigDataUrl(null)
                }}
              >
                Cancel
              </Button>
              <Button type="button" onClick={handleConfirmComplete} className="gap-2" disabled={isCompleting}>
                {isCompleting ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                {isCompleting ? 'Saving...' : 'Mark Complete'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* ─── History Detail dialog ─────────────────────────────────────── */}
        <Dialog open={historyDetailOpen} onOpenChange={setHistoryDetailOpen}>
          <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto p-0">
            {/* Header */}
            <div className="sticky top-0 z-10 bg-background border-b border-border px-6 py-4">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base pr-6">
                  <CheckCircle2 className="size-5 text-green-600 shrink-0" />
                  <span className="truncate">{selectedHistoryItem?.title}</span>
                </DialogTitle>
              </DialogHeader>
            </div>

            {selectedHistoryItem && (
              <div className="px-6 py-5 space-y-5">

                {/* Meta: date, customer, source */}
                <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-border">
                  <Badge variant="outline" className="text-xs font-normal">
                    {getSourceBadgeLabel(selectedHistoryItem.source)}
                  </Badge>
                  <span className="text-sm text-muted-foreground">
                    {selectedHistoryItem.completedDate
                      ? new Date(selectedHistoryItem.completedDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
                      : 'Date unknown'}
                  </span>
                  {selectedHistoryItem.customerName && (
                    <>
                      <span className="text-muted-foreground/40">·</span>
                      <span className="text-sm font-medium text-foreground">{selectedHistoryItem.customerName}</span>
                    </>
                  )}
                </div>

                {/* Notes */}
                {selectedHistoryItem.notes && (
                  <div className="rounded-xl bg-muted/40 px-4 py-3">
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Notes</p>
                    <p className="text-sm whitespace-pre-wrap leading-relaxed">{selectedHistoryItem.notes}</p>
                  </div>
                )}

                {/* Items used */}
                {selectedHistoryItem.items.length > 0 && (
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-2">Items / Parts Used</p>
                    <div className="rounded-xl border divide-y overflow-hidden">
                      {selectedHistoryItem.items.map((item, i) => (
                        <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                          <PackageOpen className="size-3.5 text-muted-foreground shrink-0" />
                          <span className="flex-1 text-sm font-medium">{item.name}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">×{item.qty}</span>
                          {item.price !== undefined && item.price > 0 && (
                            <span className="text-xs font-semibold text-foreground tabular-nums">
                              ₹{(item.price * item.qty).toLocaleString('en-IN')}
                            </span>
                          )}
                        </div>
                      ))}
                      {selectedHistoryItem.items.some(i => (i.price || 0) > 0) && (
                        <div className="flex items-center justify-between px-3 py-2.5 bg-muted/50">
                          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Total</span>
                          <span className="text-sm font-bold text-foreground tabular-nums">
                            ₹{selectedHistoryItem.items.reduce((s, i) => s + (i.price || 0) * i.qty, 0).toLocaleString('en-IN')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Work photo */}
                {selectedHistoryItem.photoUrl && (
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-2">Work Photo</p>
                    <button
                      type="button"
                      onClick={() => setPhotoModalUrl(selectedHistoryItem!.photoUrl)}
                      className="block w-full overflow-hidden rounded-xl border hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="View full photo"
                    >
                      <img src={selectedHistoryItem.photoUrl} alt="Completed work" className="max-h-48 w-full object-cover" />
                      <p className="text-center text-xs text-muted-foreground py-1.5 bg-muted/40">Tap to view full size</p>
                    </button>
                  </div>
                )}

                {/* Customer signature */}
                {selectedHistoryItem.customerSignatureUrl && (
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-2">Customer Signature</p>
                    <div className="rounded-xl border bg-white p-4 flex items-center justify-center min-h-[88px]">
                      <img
                        src={selectedHistoryItem.customerSignatureUrl}
                        alt="Customer signature"
                        className="max-h-24 max-w-full object-contain"
                      />
                    </div>
                  </div>
                )}

                {/* No notes/items/photo/sig placeholder */}
                {!selectedHistoryItem.notes
                  && selectedHistoryItem.items.length === 0
                  && !selectedHistoryItem.photoUrl
                  && !selectedHistoryItem.customerSignatureUrl && (
                  <div className="text-center py-6 text-sm text-muted-foreground">
                    No additional details recorded for this service.
                  </div>
                )}

              </div>
            )}

            {/* Footer */}
            <div className="sticky bottom-0 bg-background border-t border-border px-6 py-4 flex justify-end">
              <Button variant="outline" onClick={() => setHistoryDetailOpen(false)}>Close</Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Job photo lightbox */}
        <Dialog open={!!photoModalUrl} onOpenChange={(open) => !open && setPhotoModalUrl(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle>Completed Work Photo</DialogTitle></DialogHeader>
            {photoModalUrl && <img src={photoModalUrl} alt="Full-size completed work" className="max-h-[70vh] w-full rounded-lg object-contain" />}
          </DialogContent>
        </Dialog>

        {/* Receipt lightbox */}
        <Dialog open={!!receiptModalUrl} onOpenChange={(open) => !open && setReceiptModalUrl(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>Expense Receipt</DialogTitle></DialogHeader>
            {receiptModalUrl && <img src={receiptModalUrl} alt="Expense receipt" className="max-h-[75vh] w-full rounded-lg object-contain" />}
          </DialogContent>
        </Dialog>

        {/* Delete job dialog */}
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Job</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete &quot;{jobToDelete?.title}&quot;? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleConfirmDelete} disabled={deleting} className="bg-red-600 hover:bg-red-700">
                {deleting ? 'Deleting...' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Delete job history dialog */}
        {canDeleteHistory && (
          <AlertDialog open={deleteHistoryDialogOpen} onOpenChange={setDeleteHistoryDialogOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete History Entry</AlertDialogTitle>
                <AlertDialogDescription>
                  Are you sure you want to delete &quot;{historyToDelete?.title}&quot;
                  {historyToDelete?.completedDate ? ` completed on ${historyToDelete.completedDate}` : ''}? This action cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deletingHistory}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(e) => { e.preventDefault(); handleConfirmDeleteHistory() }}
                  disabled={deletingHistory}
                  className="bg-red-600 hover:bg-red-700"
                >
                  {deletingHistory ? 'Deleting...' : 'Delete'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}

        {/* Delete expense dialog */}
        <AlertDialog open={deleteExpenseDialogOpen} onOpenChange={setDeleteExpenseDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Expense</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete this {expenseToDelete?.category} expense of {expenseToDelete ? formatCurrency(expenseToDelete.amount) : ''}? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleConfirmDeleteExpense} disabled={deletingExpense} className="bg-red-600 hover:bg-red-700">
                {deletingExpense ? 'Deleting...' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Log Collection dialog */}
        <Dialog open={collectionDialogOpen} onOpenChange={setCollectionDialogOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <HandCoins className="size-5 text-emerald-600" />
                Log Customer Collection
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Record cash or payment collected from a customer by this technician on-site.
              </p>
              <div className="space-y-2">
                <Label htmlFor="collection-amount">Amount (₹) <span className="text-red-500">*</span></Label>
                <Input
                  id="collection-amount"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="e.g. 2500"
                  value={collectionAmount}
                  onChange={(e) => setCollectionAmount(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="collection-mode">Payment Mode <span className="text-red-500">*</span></Label>
                <Select value={collectionMode} onValueChange={setCollectionMode}>
                  <SelectTrigger id="collection-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_MODES.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="collection-date">Date <span className="text-red-500">*</span></Label>
                <Input
                  id="collection-date"
                  type="date"
                  value={collectionDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="collection-notes">Notes (optional)</Label>
                <Textarea
                  id="collection-notes"
                  placeholder="e.g. AMC renewal payment for Floor 3 lift..."
                  value={collectionNotes}
                  onChange={(e) => setCollectionNotes(e.target.value)}
                  className="min-h-20 resize-none"
                  rows={3}
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { setCollectionDialogOpen(false); resetCollectionDialog() }}>Cancel</Button>
                <Button
                  onClick={handleLogCollection}
                  disabled={isSubmittingCollection}
                  className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                >
                  {isSubmittingCollection ? <Loader2 className="size-4 animate-spin" /> : <HandCoins className="size-4" />}
                  {isSubmittingCollection ? 'Saving...' : 'Log Collection'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Delete collection dialog */}
        <AlertDialog open={deleteCollectionDialogOpen} onOpenChange={setDeleteCollectionDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Collection</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete this {collectionToDelete?.payment_mode} collection of{' '}
                {collectionToDelete ? formatCurrency(collectionToDelete.amount) : ''}? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleConfirmDeleteCollection}
                disabled={deletingCollection}
                className="bg-red-600 hover:bg-red-700"
              >
                {deletingCollection ? 'Deleting...' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {currentOrgId && (
          <ScanBarcodeDialog
            open={scanDialogOpen}
            onOpenChange={setScanDialogOpen}
            orgId={currentOrgId}
            categories={[]}
            onRefresh={loadTechnicianDetails}
          />
        )}

      </div>
    </DashboardLayout>
  )
}
