"use client"

import { useEffect, useState } from "react"
import { useRouter, useParams } from "next/navigation"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { supabase, type Customer, type Contract, type ServiceHistory, type Technician, type CompanyProfile, getDaysUntilService, formatServiceFrequency } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { ArrowLeft, Phone, MapPin, Mail, FileText, Wrench, Calendar, CalendarDays, CalendarRange, PhoneCall, StickyNote, ArrowUpRight, CheckCircle2, Clock, AlertTriangle, Timer, RefreshCw, Download, Share2, Loader2, Banknote, Tag, Cpu, Pencil, Plus, UserCheck, HardHat, PackageOpen, Trash2 } from "lucide-react"
import { toast } from "sonner"
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { renderSingleLogoHeader } from "@/lib/pdf-header-utils"
import { AddCustomerModal } from "@/components/add-customer-modal"
import { AddTechnicianJobModal } from "@/components/add-technician-job-modal"
import { COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS, complaintDisplayStatus, complaintHistoryDate, complaintHistoryNotes, complaintHistoryTitle, type Complaint, type ComplaintStatus } from "@/lib/complaints"

// ── Types ──────────────────────────────────────────────────────────────────────

interface ServiceRecord extends ServiceHistory {
  technicianName: string
}

interface ContractDisplay extends Contract {
  daysUntilService: number
  endDate: string | null
}

interface ContractPayment {
  id: string
  contract_id: string
  org_id: string
  payment_date: string
  amount: number
  payment_mode: string
  notes: string | null
  created_by: string | null
  created_at: string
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
  technicianName: string | null
  source: 'manual' | 'service_alert' | 'service_history' | 'complaint'
  status?: string
  notes: string | null
  photoUrl: string | null
  contractId: string | null
  items: UsedItem[]
  customerSignatureUrl?: string | null
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const safeStr = (val: any) => String(val ?? "-")

function hexToRgb(hex: string): [number, number, number] {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  return result
    ? [parseInt(result[1], 16), parseInt(result[2], 16), parseInt(result[3], 16)]
    : [24, 95, 165]
}

function getContractEndDate(startDate: string | null, durationYears: number | null): string | null {
  if (!startDate || !durationYears || durationYears <= 0) return null
  const start = new Date(startDate)
  const end = new Date(start)
  end.setFullYear(end.getFullYear() + durationYears)
  return end.toISOString().split('T')[0]
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return dateStr
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

function getStatusBadge(days: number, status: string) {
  if (days < 0) return <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20">Overdue</Badge>
  if (days === 0) return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Today</Badge>
  if (days <= 3) return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Soon</Badge>
  if (status === "active") return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20">Active</Badge>
  return <Badge variant="outline">{status}</Badge>
}

function getServiceStatusBadge(status: string) {
  switch (status) {
    case "completed": return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20 text-[11px] px-1.5 py-0">Completed</Badge>
    case "partial": return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20 text-[11px] px-1.5 py-0">Partial</Badge>
    case "cancelled": return <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20 text-[11px] px-1.5 py-0">Cancelled</Badge>
    case "not_assigned":
    case "assigned":
    case "in_progress":
    case "resolved":
      // Complaint statuses
      return <Badge variant="outline" className={`text-[11px] px-1.5 py-0 ${COMPLAINT_STATUS_CLASSES[status as ComplaintStatus]}`}>{COMPLAINT_STATUS_LABELS[status as ComplaintStatus]}</Badge>
    default: return <Badge variant="outline" className="text-[11px] px-1.5 py-0">{status}</Badge>
  }
}

function getSourceBadgeLabel(source: HistoryDisplayItem['source']): string {
  if (source === 'complaint') return 'Complaint'
  if (source === 'service_alert') return 'Service Alert'
  if (source === 'service_history') return 'Service Record'
  return 'Manual Job'
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function CustomerDetailPage() {
  const router = useRouter()
  const params = useParams()
  const { user, role } = useAuth()
  const customerId = params.id as string

  const [customer, setCustomer] = useState<Customer | null>(null)
  const [contracts, setContracts] = useState<ContractDisplay[]>([])
  const [serviceHistory, setServiceHistory] = useState<ServiceRecord[]>([])
  const [combinedHistory, setCombinedHistory] = useState<HistoryDisplayItem[]>([])
  // Complaints not resolved yet; once resolved they show in Service History
  const [openComplaints, setOpenComplaints] = useState<(Complaint & { technicianName: string | null })[]>([])
  const [profile, setProfile] = useState<CompanyProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [generatingPdf, setGeneratingPdf] = useState(false)
  const [sharingPdf, setSharingPdf] = useState(false)
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [fabOpen, setFabOpen] = useState(false)

  // ── History detail dialog ────────────────────────────────────────────────────
  const [historyDetailOpen, setHistoryDetailOpen] = useState(false)
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<HistoryDisplayItem | null>(null)
  const [photoModalUrl, setPhotoModalUrl] = useState<string | null>(null)

  // ── Payment state: keyed by contract_id ─────────────────────────────────────
  const [payments, setPayments] = useState<Record<string, ContractPayment[]>>({})

  // ── Assign Job flow ──────────────────────────────────────────────────────────
  const [techPickerOpen, setTechPickerOpen] = useState(false)
  const [assignJobModalOpen, setAssignJobModalOpen] = useState(false)
  const [selectedTechnicianId, setSelectedTechnicianId] = useState<string | null>(null)
  const [technicians, setTechnicians] = useState<Technician[]>([])
  const [loadingTechnicians, setLoadingTechnicians] = useState(false)

  // ── Service history delete state ───────────────────────────────────────────
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null)

  // ── Confirm delete dialog ──────────────────────────────────────────────────
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmLabel, setConfirmLabel] = useState('')
  const [pendingDelete, setPendingDelete] = useState<(() => void) | null>(null)

  const requestDelete = (label: string, action: () => void) => {
    setConfirmLabel(label)
    setPendingDelete(() => action)
    setConfirmOpen(true)
  }

  const confirmDelete = () => {
    pendingDelete?.()
    setConfirmOpen(false)
    setPendingDelete(null)
  }

  useEffect(() => {
    if (user?.id) {
      supabase
        .from("memberships")
        .select("org_id")
        .eq("user_id", user.id)
        .single()
        .then(({ data, error }) => {
          if (error) {
            console.error("Failed to fetch organization:", error)
            toast.error("Could not determine your organization")
          } else if (data?.org_id) {
            setCurrentOrgId(data.org_id)
          }
        })
    }
  }, [user?.id])

  useEffect(() => {
    if (!currentOrgId) return
    supabase
      .from("company_profile")
      .select("*")
      .eq("org_id", currentOrgId)
      .single()
      .then(({ data }) => {
        if (data) setProfile(data as CompanyProfile)
      })
  }, [currentOrgId])

  useEffect(() => {
    if (currentOrgId && customerId) loadCustomerDetails()
  }, [currentOrgId, customerId])

  const openAssignJobPicker = async () => {
    if (!currentOrgId) return
    setTechPickerOpen(true)
    setLoadingTechnicians(true)
    try {
      const { data, error } = await supabase
        .from('technicians')
        .select('*')
        .eq('org_id', currentOrgId)
        .order('name', { ascending: true })
      if (error) throw error
      setTechnicians((data as Technician[]) || [])
    } catch (err) {
      console.error('Failed to load technicians:', err)
      toast.error('Could not load technicians')
    } finally {
      setLoadingTechnicians(false)
    }
  }

  const handleSelectTechnician = (techId: string) => {
    setSelectedTechnicianId(techId)
    setTechPickerOpen(false)
    setAssignJobModalOpen(true)
  }

  const loadCustomerDetails = async () => {
    try {
      if (!currentOrgId) return

      const { data: customerData, error: customerError } = await supabase
        .from('customers').select('*').eq('id', customerId).eq('org_id', currentOrgId).single()

      if (customerError) throw customerError
      if (!customerData) {
        toast.error('Customer not found')
        router.push('/customers')
        return
      }

      setCustomer(customerData as Customer)

      const { data: contractsData, error: contractsError } = await supabase
        .from('contracts').select('*').eq('customer_id', customerId).eq('org_id', currentOrgId)

      if (contractsError) throw contractsError

      const contractsWithExtra = (contractsData as Contract[]).map(contract => ({
        ...contract,
        daysUntilService: getDaysUntilService(contract.next_service_date),
        endDate: contract.contract_type === 'old'
          ? (contract.end_date || null)
          : getContractEndDate(contract.start_date, contract.duration_years),
      }))

      setContracts(contractsWithExtra)

      // ── Fetch all technicians for name lookups ───────────────────────────────
      const { data: techniciansData } = await supabase
        .from('technicians').select('*').eq('org_id', currentOrgId)

      const techNameMap: Record<string, string> = {}
      ;(techniciansData as Technician[] || []).forEach(t => { techNameMap[t.id] = t.name })

      let historyWithTechnicianNames: ServiceRecord[] = []
      let historyFromServiceHistory: HistoryDisplayItem[] = []

      if (contractsData && contractsData.length > 0) {
        const contractIds = (contractsData as Contract[]).map(c => c.id)

        // ── Service history ────────────────────────────────────────────────────
        const { data: historyData, error: historyError } = await supabase
          .from('service_history').select('*').in('contract_id', contractIds).eq('org_id', currentOrgId)

        if (historyError) throw historyError

        historyWithTechnicianNames = (historyData as ServiceHistory[]).map(record => {
          return { ...record, technicianName: record.technician_id ? (techNameMap[record.technician_id] || 'Unknown') : 'Unknown' }
        })

        setServiceHistory(historyWithTechnicianNames)

        // Build service_history display items
        historyFromServiceHistory = historyWithTechnicianNames.map(record => {
          const contract = (contractsData as Contract[]).find(c => c.id === record.contract_id)
          return {
            id: `sh-${record.id}`,
            completedDate: record.service_date,
            title: contract?.contract_name || 'Service Record',
            technicianName: record.technicianName,
            source: 'service_history' as const,
            status: record.status,
            notes: record.notes,
            photoUrl: (record as any).photo_url || null,
            contractId: record.contract_id,
            items: Array.isArray((record as any).items_used)
              ? (record as any).items_used.map((i: any) => ({ name: i.name, qty: i.qty, price: i.price }))
              : [],
            customerSignatureUrl: (record as any).customer_signature_url || null,
          }
        })

        // ── Payments for all contracts ─────────────────────────────────────────
        const { data: paymentsData, error: paymentsError } = await supabase
          .from('contract_payments')
          .select('*')
          .in('contract_id', contractIds)
          .eq('org_id', currentOrgId)
          .order('payment_date', { ascending: false })

        if (!paymentsError && paymentsData) {
          const grouped: Record<string, ContractPayment[]> = {}
          for (const p of paymentsData as ContractPayment[]) {
            if (!grouped[p.contract_id]) grouped[p.contract_id] = []
            grouped[p.contract_id].push(p)
          }
          setPayments(grouped)
        }
      }

      // ── Fetch completed technician jobs for this customer ────────────────────
      const { data: techJobsData, error: techJobsError } = await supabase
        .from('technician_jobs')
        .select('*')
        .eq('customer_id', customerId)
        .eq('org_id', currentOrgId)
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })

      if (techJobsError) throw techJobsError

      const historyFromTechJobs: HistoryDisplayItem[] = ((techJobsData as any[]) || []).map(job => ({
        id: `job-${job.id}`,
        completedDate: job.completed_at ? job.completed_at.split('T')[0] : null,
        title: job.title,
        technicianName: job.technician_id ? (techNameMap[job.technician_id] || 'Unknown') : 'Unknown',
        source: job.source === 'service_alert' ? 'service_alert' as const : 'manual' as const,
        status: 'completed',
        notes: job.notes || null,
        photoUrl: job.photo_url || null,
        contractId: job.contract_id || null,
        items: Array.isArray(job.items_used)
          ? job.items_used.map((i: any) => ({ name: i.name, qty: i.qty, price: i.price }))
          : [],
        customerSignatureUrl: job.customer_signature_url || null,
      }))

      // Dedupe: drop service_history entries that already came from a technician_job completion
      const jobCompletionKeys = new Set(
        historyFromTechJobs
          .filter(j => j.contractId && j.completedDate)
          .map(j => `${j.contractId}|${j.completedDate}`)
      )
      const dedupedServiceHistory = historyFromServiceHistory.filter(item => {
        if (!item.contractId || !item.completedDate) return true
        return !jobCompletionKeys.has(`${item.contractId}|${item.completedDate}`)
      })

      // ── Complaints for this customer: open ones get their own section,
      // resolved ones join the service history ─
      const { data: complaintsData, error: complaintsError } = await supabase
        .from('complaints')
        .select('*')
        .eq('customer_id', customerId)
        .eq('org_id', currentOrgId)

      if (complaintsError) throw complaintsError

      const customerComplaints = (complaintsData as Complaint[]) || []
      setOpenComplaints(
        customerComplaints
          .filter(c => c.status !== 'resolved')
          .sort((a, b) => b.complaint_date.localeCompare(a.complaint_date))
          .map(c => ({ ...c, technicianName: c.technician_id ? (techNameMap[c.technician_id] || 'Unknown') : null }))
      )

      const historyFromComplaints: HistoryDisplayItem[] = customerComplaints.filter(c => c.status === 'resolved').map(c => ({
        id: `cmp-${c.id}`,
        completedDate: complaintHistoryDate(c),
        title: complaintHistoryTitle(c),
        technicianName: c.technician_id ? (techNameMap[c.technician_id] || 'Unknown') : null,
        source: 'complaint' as const,
        status: complaintDisplayStatus(c),
        notes: complaintHistoryNotes(c),
        photoUrl: null,
        contractId: null,
        items: [],
        customerSignatureUrl: null,
      }))

      const combined = [...historyFromTechJobs, ...dedupedServiceHistory, ...historyFromComplaints].sort((a, b) => {
        if (!a.completedDate) return 1
        if (!b.completedDate) return -1
        return b.completedDate.localeCompare(a.completedDate)
      })

      setCombinedHistory(combined)

    } catch (error) {
      console.error('Error loading customer details:', error)
      toast.error('Failed to load customer details')
    } finally {
      setLoading(false)
    }
  }

  // ── Delete service history item ────────────────────────────────────────────
  const handleDeleteHistoryItem = async (item: HistoryDisplayItem) => {
    if (!currentOrgId) return
    setDeletingHistoryId(item.id)
    try {
      if (item.id.startsWith('sh-')) {
        // Came from service_history table
        const recordId = item.id.replace('sh-', '')
        const { error } = await supabase
          .from('service_history')
          .delete()
          .eq('id', recordId)
          .eq('org_id', currentOrgId)
        if (error) throw error
      } else if (item.id.startsWith('job-')) {
        // Came from technician_jobs table
        const jobId = item.id.replace('job-', '')
        const { error } = await supabase
          .from('technician_jobs')
          .delete()
          .eq('id', jobId)
          .eq('org_id', currentOrgId)
        if (error) throw error
      } else if (item.id.startsWith('cmp-')) {
        // Came from complaints table
        const complaintId = item.id.replace('cmp-', '')
        const { error } = await supabase
          .from('complaints')
          .delete()
          .eq('id', complaintId)
          .eq('org_id', currentOrgId)
        if (error) throw error
      }
      setCombinedHistory(prev => prev.filter(h => h.id !== item.id))
      toast.success('Service record deleted')
    } catch (err) {
      console.error('Error deleting service record:', err)
      toast.error('Failed to delete service record')
    } finally {
      setDeletingHistoryId(null)
    }
  }

  // ── Shared PDF builder ─────────────────────────────────────────────────────
  const buildCustomerReportPdf = async (): Promise<{ doc: jsPDF; filename: string } | null> => {
    if (!customer) return null

    const pageW = 210
    const margin = 15
    const [tr, tg, tb] = hexToRgb(profile?.theme_color ?? "#185FA5")

    let logoBase64: string | null = null
    let logoFormat: "JPEG" | "PNG" = "PNG"
    if (profile?.logo_url) {
      try {
        const blob = await (await fetch(profile.logo_url)).blob()
        logoFormat = /jpe?g/i.test(blob.type) ? "JPEG" : "PNG"
        logoBase64 = await new Promise<string>((res, rej) => {
          const rd = new FileReader()
          rd.onloadend = () => res(rd.result as string)
          rd.onerror = rej
          rd.readAsDataURL(blob)
        })
      } catch { /* skip logo */ }
    }

    let stampBase64: string | null = null
    let stampFormat: "JPEG" | "PNG" = "PNG"
    if (profile?.stamp_url) {
      try {
        const blob = await (await fetch(profile.stamp_url, { cache: "no-store" })).blob()
        stampFormat = /jpe?g/i.test(blob.type) ? "JPEG" : "PNG"
        stampBase64 = await new Promise<string>((res, rej) => {
          const rd = new FileReader()
          rd.onloadend = () => res(rd.result as string)
          rd.onerror = rej
          rd.readAsDataURL(blob)
        })
      } catch { /* skip stamp */ }
    }

    const sortedHistory = serviceHistory.slice().sort((a, b) =>
      String(b.service_date || "").localeCompare(String(a.service_date || ""))
    )

    const allPaymentsList = Object.values(payments).flat()

    const renderReport = (doc: jsPDF): number => {
      let y = margin

      if (profile) {
        y = renderSingleLogoHeader(doc, profile, y, logoBase64, pageW, margin, [tr, tg, tb])
      } else {
        y += 12
      }

      doc.setFontSize(15)
      doc.setFont("helvetica", "bold")
      doc.setTextColor(tr, tg, tb)
      doc.text("CUSTOMER REPORT", pageW - margin, y, { align: "right" })

      y += 5
      doc.setFontSize(9)
      doc.setFont("helvetica", "normal")
      doc.setTextColor(80, 80, 80)
      doc.text(
        "Generated: " + new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" }),
        pageW - margin, y, { align: "right" }
      )
      y += 3
      doc.setDrawColor(tr, tg, tb)
      doc.setLineWidth(0.4)
      doc.line(margin, y, pageW - margin, y)
      y += 6

      autoTable(doc, {
        startY: y,
        head: [["CUSTOMER DETAILS", ""]],
        body: [
          ["Name", safeStr(customer.name)],
          ["Phone", safeStr(customer.phone)],
          ...(customer.alternate_phone
            ? [["Alternate Phone", safeStr(customer.alternate_phone)]]
            : []),
          ["Address", safeStr(customer.address)],
          ...((customer as any).brand ? [["Brand", safeStr((customer as any).brand)]] : []),
          ...((customer as any).machine_name ? [["Machine Name", safeStr((customer as any).machine_name)]] : []),
          ["Notes", safeStr(customer.notes)],
        ],
        theme: "grid",
        headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 9, fontStyle: "bold" },
        bodyStyles: { fontSize: 9, textColor: [40, 40, 40] },
        columnStyles: {
          0: { cellWidth: 50, fontStyle: "bold", fillColor: [248, 250, 252] },
          1: { cellWidth: "auto" },
        },
        margin: { left: margin, right: margin },
      })
      y = (doc as any).lastAutoTable.finalY + 6

      const totalValue = contracts.reduce((sum, c) => sum + Number(c.contracts_price ?? 0), 0)
      const totalReceived = allPaymentsList.reduce((sum, p) => sum + Number(p.amount), 0)
      const totalOutstanding = Math.max(0, totalValue - totalReceived)

      doc.setFontSize(9)
      doc.setFont("helvetica", "bold")
      doc.setTextColor(tr, tg, tb)
      doc.text("PAYMENT SUMMARY", margin, y)
      y += 3

      autoTable(doc, {
        startY: y,
        head: [["TOTAL VALUE", "RECEIVED", "OUTSTANDING"]],
        body: [[
          totalValue > 0 ? `Rs. ${totalValue.toLocaleString("en-IN")}` : "—",
          `Rs. ${totalReceived.toLocaleString("en-IN")}`,
          totalOutstanding > 0 ? `Rs. ${totalOutstanding.toLocaleString("en-IN")}` : "—",
        ]],
        theme: "grid",
        headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 8, fontStyle: "bold", halign: "center" },
        bodyStyles: { fontSize: 9, textColor: [40, 40, 40], halign: "center" },
        margin: { left: margin, right: margin },
      })
      y = (doc as any).lastAutoTable.finalY + 4

      if (contracts.length > 0) {
        autoTable(doc, {
          startY: y,
          head: [["CONTRACT", "PRICE", "RECEIVED", "OUTSTANDING"]],
          body: contracts.map(c => {
            const cPayments = payments[c.id] ?? []
            const cReceived = cPayments.reduce((s, p) => s + Number(p.amount), 0)
            const cValue = Number(c.contracts_price ?? 0)
            const cOutstanding = Math.max(0, cValue - cReceived)
            return [
              safeStr(c.contract_name),
              cValue > 0 ? `Rs. ${cValue.toLocaleString("en-IN")}` : "—",
              `Rs. ${cReceived.toLocaleString("en-IN")}`,
              cOutstanding > 0 ? `Rs. ${cOutstanding.toLocaleString("en-IN")}` : "Paid",
            ]
          }),
          theme: "striped",
          headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 8, fontStyle: "bold" },
          bodyStyles: { fontSize: 8, textColor: [40, 40, 40] },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          columnStyles: {
            0: { cellWidth: "auto" },
            1: { cellWidth: 30 },
            2: { cellWidth: 30 },
            3: { cellWidth: 30 },
          },
          margin: { left: margin, right: margin },
        })
        y = (doc as any).lastAutoTable.finalY + 8
      }

      doc.setFontSize(9)
      doc.setFont("helvetica", "bold")
      doc.setTextColor(tr, tg, tb)
      doc.text("CONTRACTS", margin, y)
      y += 3

      if (contracts.length === 0) {
        y += 4
        doc.setFont("helvetica", "italic")
        doc.setFontSize(9)
        doc.setTextColor(150, 150, 150)
        doc.text("No contracts found for this customer.", margin, y)
        y += 6
      } else {
        autoTable(doc, {
          startY: y,
          head: [["CONTRACT", "FREQUENCY", "PRICE", "LAST SERVICE", "NEXT SERVICE", "STATUS"]],
          body: contracts.map(c => [
            safeStr(c.contract_name),
            formatServiceFrequency(c.frequency_days || 30),
            c.contracts_price != null ? `Rs. ${Number(c.contracts_price).toLocaleString("en-IN")}` : "—",
            formatDate(c.start_date),
            formatDate(c.next_service_date),
            c.status,
          ]),
          theme: "striped",
          headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 8, fontStyle: "bold" },
          bodyStyles: { fontSize: 8, textColor: [40, 40, 40] },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          columnStyles: {
            0: { cellWidth: "auto" },
            1: { cellWidth: 25 },
            2: { cellWidth: 25 },
            3: { cellWidth: 30 },
            4: { cellWidth: 30 },
            5: { cellWidth: 25 },
          },
          margin: { left: margin, right: margin },
        })
        y = (doc as any).lastAutoTable.finalY + 8
      }

      doc.setFontSize(9)
      doc.setFont("helvetica", "bold")
      doc.setTextColor(tr, tg, tb)
      doc.text("SERVICE HISTORY", margin, y)
      y += 3

      if (sortedHistory.length === 0) {
        y += 4
        doc.setFont("helvetica", "italic")
        doc.setFontSize(9)
        doc.setTextColor(150, 150, 150)
        doc.text("No service records found.", margin, y)
        y += 6
      } else {
        autoTable(doc, {
          startY: y,
          head: [["DATE", "TECHNICIAN", "STATUS", "NOTES"]],
          body: sortedHistory.map(r => [
            formatDate(r.service_date),
            safeStr(r.technicianName),
            String(r.status || "").charAt(0).toUpperCase() + String(r.status || "").slice(1),
            safeStr(r.notes || "—"),
          ]),
          theme: "striped",
          headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 9, fontStyle: "bold" },
          bodyStyles: { fontSize: 9, textColor: [40, 40, 40] },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          columnStyles: {
            0: { cellWidth: 30 },
            1: { cellWidth: 42 },
            2: { cellWidth: 28 },
            3: { cellWidth: "auto" },
          },
          margin: { left: margin, right: margin },
        })
        y = (doc as any).lastAutoTable.finalY + 8
      }

      let sigY = y + 6
      if (stampBase64) {
        doc.addImage(stampBase64, stampFormat, pageW - margin - 30, sigY, 30, 30)
        sigY += 32
      } else {
        sigY += 10
      }

      doc.setDrawColor(200, 200, 200)
      doc.setLineWidth(0.4)
      doc.line(pageW - margin - 45, sigY, pageW - margin, sigY)
      sigY += 4
      doc.setFontSize(8)
      doc.setFont("helvetica", "normal")
      doc.setTextColor(120, 120, 120)
      doc.text("Authorized Signatory", pageW - margin, sigY, { align: "right" })
      doc.text(safeStr(profile?.company_name || user?.email), pageW - margin, sigY + 3.5, { align: "right" })

      const footerY = sigY + 12
      doc.setFontSize(8)
      doc.setTextColor(150, 150, 150)
      doc.text("Generated by Remindi · remindi.online", pageW / 2, footerY, { align: "center" })
      return footerY + 6
    }

    const scratch = new jsPDF({ orientation: "portrait", unit: "mm", format: [pageW, 2000] })
    const measuredHeight = Math.max(renderReport(scratch), 100)
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [pageW, measuredHeight] })
    renderReport(doc)

    const safeName = (customer.name || "customer").replace(/[^a-z0-9]/gi, "_")
    return { doc, filename: `Customer-Report-${safeName}.pdf` }
  }

  const handleDownloadPdf = async () => {
    setGeneratingPdf(true)
    try {
      const result = await buildCustomerReportPdf()
      if (!result) return
      result.doc.save(result.filename)
      toast.success("PDF downloaded")
    } catch (err) {
      toast.error("PDF failed: " + (err instanceof Error ? err.message : "Unknown error"))
    } finally {
      setGeneratingPdf(false)
    }
  }

  const handleSharePdf = async () => {
    setSharingPdf(true)
    try {
      const result = await buildCustomerReportPdf()
      if (!result) return
      const { doc, filename } = result
      const file = new File([doc.output("blob")], filename, { type: "application/pdf" })

      if (
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: `Customer Report — ${customer?.name ?? ""}`,
          text: `Customer report for ${customer?.name ?? ""}`,
        })
      } else {
        doc.save(filename)
        const waText = encodeURIComponent(
          `Hi, please find the report for *${customer?.name ?? ""}*.\n\nRegards,\n${profile?.company_name ?? user?.email ?? ""}`
        )
        window.open(`https://wa.me/?text=${waText}`, "_blank")
        toast.info("PDF saved. Open WhatsApp and attach it there.")
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return
      console.error("Share error:", err)
      toast.error("Could not share: " + (err instanceof Error ? err.message : "Unknown error"))
    } finally {
      setSharingPdf(false)
    }
  }

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex flex-col gap-5 pb-20 md:pb-0">
          <div className="flex items-center gap-3">
            <div className="size-9 rounded-md bg-muted animate-pulse shrink-0" />
            <div className="flex size-14 rounded-xl bg-muted animate-pulse shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-6 bg-muted rounded w-2/5 animate-pulse" />
              <div className="h-4 bg-muted rounded w-1/4 animate-pulse" />
            </div>
          </div>
          <div className="flex gap-2 ml-[108px]">
            <div className="h-9 w-24 bg-muted rounded-md animate-pulse" />
            <div className="h-9 w-28 bg-muted rounded-md animate-pulse" />
          </div>
          <div className="rounded-xl border bg-card p-5 space-y-4 animate-pulse">
            {[1,2,3].map(i => (
              <div key={i} className="flex items-center gap-3">
                <div className="size-8 rounded-lg bg-muted shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-2.5 bg-muted rounded w-1/5" />
                  <div className="h-4 bg-muted rounded w-2/5" />
                </div>
              </div>
            ))}
          </div>
          <div className="h-4 bg-muted rounded w-1/3 animate-pulse" />
          {[1,2].map(i => (
            <div key={i} className="h-28 rounded-xl bg-muted animate-pulse" />
          ))}
        </div>
      </DashboardLayout>
    )
  }

  if (!customer) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
          <div className="flex size-16 items-center justify-center rounded-full bg-muted">
            <Phone className="size-7 text-muted-foreground" />
          </div>
          <div>
            <p className="font-semibold text-foreground">Customer not found</p>
            <p className="text-sm text-muted-foreground mt-1">This customer may have been deleted or you don't have access.</p>
          </div>
          <Button onClick={() => router.push('/customers')} variant="outline" size="sm">
            <ArrowLeft className="mr-2 size-4" /> Back to Customers
          </Button>
        </div>
      </DashboardLayout>
    )
  }

  const activeContracts = contracts.filter(c => c.status === 'active').length
  const overdueContracts = contracts.filter(c => c.daysUntilService < 0).length

  const allPaymentsList = Object.values(payments).flat()
  const totalContractValue = contracts.reduce((sum, c) => sum + Number(c.contracts_price ?? 0), 0)
  const totalReceived = allPaymentsList.reduce((sum, p) => sum + Number(p.amount), 0)
  const totalOutstanding = Math.max(0, totalContractValue - totalReceived)
  const overallPercent = totalContractValue > 0
    ? Math.min(100, Math.round((totalReceived / totalContractValue) * 100))
    : 0
  const hasPaymentData = allPaymentsList.length > 0 || totalContractValue > 0

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-5 pb-20 md:pb-6">

        {/* ── Page Header ── */}
        <div className="flex items-start gap-3">
          {role !== 'technician' && (
            <Button variant="ghost" size="icon" onClick={() => router.push('/customers')} className="size-9 shrink-0 mt-1">
              <ArrowLeft className="size-4" />
              <span className="sr-only">Back</span>
            </Button>
          )}

          <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-primary/10 border border-primary/20">
            <span className="text-2xl font-bold text-primary leading-none">
              {customer.name.charAt(0).toUpperCase()}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="text-xl md:text-2xl font-bold text-foreground leading-tight truncate">
              {customer.name}
            </h1>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <span className="text-sm text-muted-foreground">
                {contracts.length} contract{contracts.length !== 1 ? 's' : ''}
              </span>
              {overdueContracts > 0 && (
                <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20 text-[10px] px-1.5 py-0">
                  {overdueContracts} overdue
                </Badge>
              )}
              {activeContracts > 0 && overdueContracts === 0 && (
                <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20 text-[10px] px-1.5 py-0">
                  {activeContracts} active
                </Badge>
              )}
            </div>
          </div>

          {/* Desktop actions */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <Button
              onClick={handleDownloadPdf}
              disabled={generatingPdf || sharingPdf}
              variant="outline"
              size="sm"
              className="gap-1.5"
            >
              {generatingPdf ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              PDF
            </Button>
            <Button
              onClick={handleSharePdf}
              disabled={sharingPdf || generatingPdf}
              variant="outline"
              size="sm"
              className="gap-1.5"
            >
              {sharingPdf ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />}
              Share
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={openAssignJobPicker}>
              <HardHat className="size-4" />
              Assign Job
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setEditModalOpen(true)}>
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button size="sm" className="gap-1.5" onClick={() => setFabOpen(true)}>
              <Plus className="size-4" />
              Create
            </Button>
          </div>
        </div>

        {/* ── Mobile quick-action buttons ── */}
        <div className="flex gap-2 md:hidden">
          <Button variant="outline" className="flex-1 h-10 gap-1.5 text-xs" onClick={openAssignJobPicker}>
            <HardHat className="size-3.5" />
            Assign Job
          </Button>
          <Button variant="outline" className="flex-1 h-10 gap-1.5 text-xs" onClick={() => setEditModalOpen(true)}>
            <Pencil className="size-3.5" />
            Edit
          </Button>
          <Button
            onClick={handleDownloadPdf}
            disabled={generatingPdf || sharingPdf}
            variant="outline"
            className="flex-1 gap-1.5 h-10 text-xs"
          >
            {generatingPdf ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            PDF
          </Button>
          <Button
            onClick={handleSharePdf}
            disabled={sharingPdf || generatingPdf}
            variant="outline"
            className="flex-1 gap-1.5 h-10 text-xs"
          >
            {sharingPdf ? <Loader2 className="size-3.5 animate-spin" /> : <Share2 className="size-3.5" />}
            Share
          </Button>
        </div>

        {/* ── Contact Information Card ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-md bg-primary/10">
                <Phone className="size-3.5 text-primary" />
              </span>
              Contact Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">

            <div className="flex items-center gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                <PhoneCall className="size-3.5 text-muted-foreground" />
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Phone</p>
                <a href={`tel:${customer.phone}`} className="font-medium text-primary hover:underline text-sm">
                  {customer.phone}
                </a>
              </div>
            </div>

            {customer.alternate_phone && (
              <div className="flex items-center gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <PhoneCall className="size-3.5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Alternate Phone</p>
                  <a href={`tel:${customer.alternate_phone}`} className="font-medium text-primary hover:underline text-sm">
                    {customer.alternate_phone}
                  </a>
                </div>
              </div>
            )}

            {customer.email && (
              <div className="flex items-center gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <Mail className="size-3.5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Email</p>
                  <a href={`mailto:${customer.email}`} className="font-medium text-primary hover:underline text-sm">
                    {customer.email}
                  </a>
                </div>
              </div>
            )}

            <div className="flex items-start gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                <MapPin className="size-3.5 text-muted-foreground" />
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Address</p>
                <p className="font-medium text-foreground text-sm">{customer.address}</p>
                {((customer as any).district || (customer as any).state || (customer as any).pin_code) && (
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {[(customer as any).district, (customer as any).state, (customer as any).pin_code]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
            </div>

            {((customer as any).brand || (customer as any).machine_name) && (
              <div className="grid grid-cols-2 gap-3">
                {(customer as any).brand && (
                  <div className="flex items-start gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                      <Tag className="size-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Brand</p>
                      <p className="font-medium text-foreground text-sm">{(customer as any).brand}</p>
                    </div>
                  </div>
                )}
                {(customer as any).machine_name && (
                  <div className="flex items-start gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                      <Cpu className="size-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Machine Name</p>
                      <p className="font-medium text-foreground text-sm">{(customer as any).machine_name}</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {customer.notes && (
              <div className="flex items-start gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                  <StickyNote className="size-3.5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Notes</p>
                  <p className="font-medium text-foreground text-sm whitespace-pre-wrap">{customer.notes}</p>
                </div>
              </div>
            )}

          </CardContent>
        </Card>

        {/* ── PAYMENT SUMMARY SECTION ── */}
        {hasPaymentData && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-md bg-primary/10">
                  <Banknote className="size-3.5 text-primary" />
                </span>
                Payment Summary
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-muted/50 px-3 py-2.5 text-center">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-1">Total Value</p>
                  <p className="font-semibold text-foreground text-sm">
                    {totalContractValue > 0 ? `₹${totalContractValue.toLocaleString('en-IN')}` : '—'}
                  </p>
                </div>
                <div className="rounded-lg bg-alert-success/10 px-3 py-2.5 text-center">
                  <p className="text-[10px] text-alert-success uppercase tracking-wide mb-1">Received</p>
                  <p className="font-semibold text-alert-success text-sm">
                    ₹{totalReceived.toLocaleString('en-IN')}
                  </p>
                </div>
                <div className={`rounded-lg px-3 py-2.5 text-center ${totalOutstanding > 0 ? 'bg-alert-overdue/10' : 'bg-muted/50'}`}>
                  <p className={`text-[10px] uppercase tracking-wide mb-1 ${totalOutstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>
                    Outstanding
                  </p>
                  <p className={`font-semibold text-sm ${totalOutstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>
                    {totalOutstanding > 0 ? `₹${totalOutstanding.toLocaleString('en-IN')}` : '—'}
                  </p>
                </div>
              </div>

              {totalContractValue > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs text-muted-foreground">{overallPercent}% collected across all contracts</p>
                    <p className="text-xs text-muted-foreground">{allPaymentsList.length} payment{allPaymentsList.length !== 1 ? 's' : ''}</p>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${overallPercent >= 100 ? 'bg-alert-success' : 'bg-primary'}`}
                      style={{ width: `${overallPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* DESKTOP: Per-contract payment breakdown */}
              {contracts.length > 0 && (
                <div className="hidden md:block">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
                    Per-Contract Breakdown
                  </p>
                  <div className="rounded-lg border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="font-semibold text-foreground text-xs">Contract</TableHead>
                          <TableHead className="font-semibold text-foreground text-xs">Price</TableHead>
                          <TableHead className="font-semibold text-foreground text-xs">Received</TableHead>
                          <TableHead className="font-semibold text-foreground text-xs">Outstanding</TableHead>
                          <TableHead className="font-semibold text-foreground text-xs w-[120px]">Progress</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {contracts.map((contract, i) => {
                          const cPayments = payments[contract.id] ?? []
                          const cReceived = cPayments.reduce((s, p) => s + Number(p.amount), 0)
                          const cValue = Number(contract.contracts_price ?? 0)
                          const cOutstanding = Math.max(0, cValue - cReceived)
                          const cPercent = cValue > 0 ? Math.min(100, Math.round((cReceived / cValue) * 100)) : 0
                          return (
                            <TableRow
                              key={contract.id}
                              className={`cursor-pointer ${i % 2 !== 0 ? 'bg-muted/20' : ''}`}
                              onClick={() => router.push(`/contracts/${contract.id}`)}
                            >
                              <TableCell className="font-medium text-sm">
                                <div className="flex items-center gap-1.5">
                                  <FileText className="size-3.5 text-muted-foreground shrink-0" />
                                  <span className="truncate max-w-[140px]">{contract.contract_name}</span>
                                </div>
                              </TableCell>
                              <TableCell className="text-sm">
                                {cValue > 0 ? `₹${cValue.toLocaleString('en-IN')}` : '—'}
                              </TableCell>
                              <TableCell>
                                <span className="text-sm font-medium text-alert-success">
                                  ₹{cReceived.toLocaleString('en-IN')}
                                </span>
                              </TableCell>
                              <TableCell>
                                {cOutstanding > 0 ? (
                                  <span className="text-sm font-medium text-alert-overdue">
                                    ₹{cOutstanding.toLocaleString('en-IN')}
                                  </span>
                                ) : (
                                  <span className="text-xs text-alert-success font-medium">Paid</span>
                                )}
                              </TableCell>
                              <TableCell>
                                {cValue > 0 ? (
                                  <div className="flex items-center gap-2">
                                    <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${cPercent >= 100 ? 'bg-alert-success' : 'bg-primary'}`}
                                        style={{ width: `${cPercent}%` }}
                                      />
                                    </div>
                                    <span className="text-[10px] text-muted-foreground w-7 text-right">{cPercent}%</span>
                                  </div>
                                ) : (
                                  <span className="text-xs text-muted-foreground">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* MOBILE: Per-contract payment breakdown cards */}
              {contracts.length > 0 && (
                <div className="md:hidden space-y-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                    Per-Contract Breakdown
                  </p>
                  {contracts.map((contract) => {
                    const cPayments = payments[contract.id] ?? []
                    const cReceived = cPayments.reduce((s, p) => s + Number(p.amount), 0)
                    const cValue = Number(contract.contracts_price ?? 0)
                    const cOutstanding = Math.max(0, cValue - cReceived)
                    const cPercent = cValue > 0 ? Math.min(100, Math.round((cReceived / cValue) * 100)) : 0
                    return (
                      <div
                        key={contract.id}
                        className="rounded-lg border bg-card px-3 py-3 cursor-pointer active:scale-[0.99] transition-transform"
                        onClick={() => router.push(`/contracts/${contract.id}`)}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileText className="size-3.5 text-muted-foreground shrink-0" />
                            <p className="text-sm font-medium truncate">{contract.contract_name}</p>
                          </div>
                          <ArrowUpRight className="size-3.5 text-muted-foreground shrink-0" />
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-center mb-2.5">
                          <div>
                            <p className="text-[9px] text-muted-foreground uppercase tracking-wide mb-0.5">Value</p>
                            <p className="text-xs font-medium">{cValue > 0 ? `₹${cValue.toLocaleString('en-IN')}` : '—'}</p>
                          </div>
                          <div>
                            <p className="text-[9px] text-alert-success uppercase tracking-wide mb-0.5">Received</p>
                            <p className="text-xs font-semibold text-alert-success">₹{cReceived.toLocaleString('en-IN')}</p>
                          </div>
                          <div>
                            <p className={`text-[9px] uppercase tracking-wide mb-0.5 ${cOutstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>
                              Due
                            </p>
                            <p className={`text-xs font-semibold ${cOutstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>
                              {cOutstanding > 0 ? `₹${cOutstanding.toLocaleString('en-IN')}` : 'Paid'}
                            </p>
                          </div>
                        </div>
                        {cValue > 0 && (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                              <div
                                className={`h-full rounded-full ${cPercent >= 100 ? 'bg-alert-success' : 'bg-primary'}`}
                                style={{ width: `${cPercent}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-muted-foreground">{cPercent}%</span>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

            </CardContent>
          </Card>
        )}

        {/* ── Contracts section header ── */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <FileText className="size-4 text-muted-foreground" />
              Contracts
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {contracts.length} contract{contracts.length !== 1 ? 's' : ''} for this customer
            </p>
          </div>
        </div>

        {/* ── DESKTOP: Contracts Table ── */}
        <Card className="hidden md:block -mt-2">
          <CardContent className="p-0">
            {contracts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
                <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                  <FileText className="size-5 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground">No contracts yet for this customer</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="font-semibold text-foreground">Contract</TableHead>
                      <TableHead className="font-semibold text-foreground">Frequency</TableHead>
                      <TableHead className="font-semibold text-foreground">Price</TableHead>
                      <TableHead className="font-semibold text-foreground">Contract End</TableHead>
                      <TableHead className="font-semibold text-foreground">Last Service</TableHead>
                      <TableHead className="font-semibold text-foreground">Next Service</TableHead>
                      <TableHead className="font-semibold text-foreground">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {contracts.map((contract, i) => {
                      const frequencyLabel = formatServiceFrequency(contract.frequency_days)
                      const d = contract.daysUntilService
                      return (
                        <TableRow
                          key={contract.id}
                          className={`cursor-pointer transition-colors ${i % 2 !== 0 ? 'bg-muted/20' : ''}`}
                          onClick={() => router.push(`/contracts/${contract.id}`)}
                        >
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              <FileText className="size-4 text-muted-foreground shrink-0" />
                              {contract.contract_name}
                            </div>
                          </TableCell>
                          <TableCell>{frequencyLabel}</TableCell>
                          <TableCell>
                            {contract.contracts_price != null
                              ? `₹${contract.contracts_price.toLocaleString('en-IN')}`
                              : '—'}
                          </TableCell>
                          <TableCell>{formatDate(contract.endDate)}</TableCell>
                          <TableCell>{formatDate(contract.start_date)}</TableCell>
                          <TableCell>
                            <span className={d < 0 ? 'text-alert-overdue font-medium' : d <= 3 ? 'text-alert-due-today font-medium' : ''}>
                              {formatDate(contract.next_service_date)}
                            </span>
                          </TableCell>
                          <TableCell>{getStatusBadge(contract.daysUntilService, contract.status)}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── MOBILE: Contract Cards ── */}
        <div className="flex flex-col gap-3 md:hidden -mt-2">
          {contracts.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-10 gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                <FileText className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">No contracts yet for this customer</p>
            </div>
          ) : (
            contracts.map((contract) => {
              const frequencyLabel = formatServiceFrequency(contract.frequency_days)
              const d = contract.daysUntilService
              const isOverdue = d < 0
              const isDueToday = d === 0
              const isUpcoming = d > 0 && d <= 3

              const borderColor =
                isOverdue ? 'border-l-[3px] border-l-alert-overdue' :
                isDueToday || isUpcoming ? 'border-l-[3px] border-l-alert-due-today' :
                contract.status === 'active' ? 'border-l-[3px] border-l-alert-success' : ''

              const countdownLabel =
                isOverdue ? `${Math.abs(d)}d overdue` :
                isDueToday ? 'Due today' :
                isUpcoming ? `in ${d}d` : null

              return (
                <Card
                  key={contract.id}
                  className={`cursor-pointer transition-all active:scale-[0.99] hover:shadow-md overflow-hidden ${borderColor}`}
                  onClick={() => router.push(`/contracts/${contract.id}`)}
                >
                  <CardHeader className="pb-0 pt-4 px-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                          <FileText className="size-4 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold leading-tight text-foreground truncate">
                            {contract.contract_name}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {frequencyLabel} · {contract.contracts_price != null ? `₹${contract.contracts_price.toLocaleString('en-IN')}` : '—'}
                          </p>
                        </div>
                      </div>
                      {getStatusBadge(d, contract.status)}
                    </div>
                  </CardHeader>

                  <CardContent className="px-4 pt-3 pb-0">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Last Service</p>
                        <p className="text-sm font-medium">{formatDate(contract.start_date)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Next Service</p>
                        <div className="flex items-center gap-1.5">
                          <p className={`text-sm font-medium ${isOverdue ? 'text-alert-overdue' : isDueToday || isUpcoming ? 'text-alert-due-today' : ''}`}>
                            {formatDate(contract.next_service_date)}
                          </p>
                          {countdownLabel && (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${isOverdue ? 'bg-alert-overdue/10 text-alert-overdue' : 'bg-alert-due-today/10 text-alert-due-today'}`}>
                              {countdownLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="col-span-2">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Contract End</p>
                        <p className="text-sm font-medium">{formatDate(contract.endDate)}</p>
                      </div>
                    </div>
                  </CardContent>

                  <div className="flex items-center justify-end px-4 pt-2 pb-3 border-t border-border mt-3">
                    <ArrowUpRight className="size-4 text-muted-foreground" />
                  </div>
                </Card>
              )
            })
          )}
        </div>

        {/* ════════════════════════════════════════════════════════════════
            OPEN COMPLAINTS (resolved ones are in Service History)
        ════════════════════════════════════════════════════════════════ */}

        {openComplaints.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold text-foreground flex items-center gap-2">
                  <AlertTriangle className="size-4 text-amber-600" />
                  Open Complaints
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {openComplaints.length} complaint{openComplaints.length !== 1 ? 's' : ''} not resolved yet
                </p>
              </div>
              <Button variant="outline" size="sm" className="gap-1" onClick={() => router.push('/complaints')}>
                Complaints
                <ArrowUpRight className="size-3.5" />
              </Button>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {openComplaints.map(c => {
                const status = complaintDisplayStatus(c)
                return (
                  <Card key={c.id} className="border-l-4 border-l-amber-400">
                    <CardContent className="p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium line-clamp-2">{c.problem_note}</p>
                        <Badge variant="outline" className={`shrink-0 text-[11px] px-1.5 py-0 ${COMPLAINT_STATUS_CLASSES[status]}`}>
                          {COMPLAINT_STATUS_LABELS[status]}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(c.complaint_date)} · {c.technicianName ? `Technician: ${c.technicianName}` : 'No technician yet'}
                      </p>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            SERVICE HISTORY SECTION
        ════════════════════════════════════════════════════════════════ */}

        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <Wrench className="size-4 text-muted-foreground" />
              Service History
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {combinedHistory.length} record{combinedHistory.length !== 1 ? 's' : ''} across all contracts &amp; jobs
            </p>
          </div>
        </div>

        {/* ── DESKTOP: Service History Table ── */}
        <Card className="hidden md:block -mt-2">
          <CardContent className="p-0">
            {combinedHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
                <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                  <Wrench className="size-5 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground">No service records yet</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="font-semibold text-foreground">Date</TableHead>
                      <TableHead className="font-semibold text-foreground">Title / Contract</TableHead>
                      <TableHead className="font-semibold text-foreground">Technician</TableHead>
                      <TableHead className="font-semibold text-foreground">Source</TableHead>
                      <TableHead className="font-semibold text-foreground">Status</TableHead>
                      <TableHead className="font-semibold text-foreground max-w-[200px]">Notes</TableHead>
                      {role !== 'technician' && <TableHead className="w-10" />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {combinedHistory.map((item, i) => (
                      <TableRow
                        key={item.id}
                        className={`cursor-pointer hover:bg-muted/50 transition-colors ${i % 2 !== 0 ? 'bg-muted/20' : ''}`}
                        onClick={() => { setSelectedHistoryItem(item); setHistoryDetailOpen(true) }}
                      >
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <CalendarDays className="size-4 text-muted-foreground shrink-0" />
                            {formatDate(item.completedDate)}
                          </div>
                        </TableCell>
                        <TableCell className="font-medium max-w-[180px]">
                          <span className="truncate block">{item.title}</span>
                        </TableCell>
                        <TableCell>
                          {item.technicianName ? (
                            <div className="flex items-center gap-2">
                              <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                                {item.technicianName.charAt(0)}
                              </div>
                              {item.technicianName}
                            </div>
                          ) : '—'}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs font-normal">
                            {getSourceBadgeLabel(item.source)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {item.status ? getServiceStatusBadge(item.status) : '—'}
                        </TableCell>
                        <TableCell className="max-w-[200px]">
                          <span className="text-sm text-muted-foreground line-clamp-2">{item.notes || '—'}</span>
                        </TableCell>
                        {role !== 'technician' && (
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-alert-overdue"
                              disabled={deletingHistoryId === item.id}
                              onClick={() => requestDelete('service record', () => handleDeleteHistoryItem(item))}
                            >
                              {deletingHistoryId === item.id
                                ? <Loader2 className="size-3.5 animate-spin" />
                                : <Trash2 className="size-3.5" />
                              }
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── MOBILE: Service History — timeline ── */}
        <div className="md:hidden -mt-2">
          {combinedHistory.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-10 gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                <Wrench className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">No service records yet</p>
            </div>
          ) : (
            <div className="rounded-xl border bg-card divide-y divide-border overflow-hidden">
              {combinedHistory.map((item) => {
                const dotColor =
                  item.status === 'completed' ? 'bg-alert-success' :
                  item.status === 'partial' ? 'bg-alert-due-today' :
                  item.status === 'cancelled' ? 'bg-alert-overdue' :
                  item.source === 'complaint' && item.status !== 'resolved' ? 'bg-amber-500' : 'bg-green-500'
                return (
                  <div
                    key={item.id}
                    className="flex items-start gap-3 px-4 py-3.5 cursor-pointer hover:bg-muted/30 active:bg-muted/50 transition-colors"
                    onClick={() => { setSelectedHistoryItem(item); setHistoryDetailOpen(true) }}
                  >
                    <div className="flex flex-col items-center shrink-0 mt-1.5">
                      <div className={`size-2.5 rounded-full ${dotColor}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground leading-snug truncate">{item.title}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">{formatDate(item.completedDate)}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge variant="outline" className="text-[10px] font-normal px-1.5 py-0">
                            {getSourceBadgeLabel(item.source)}
                          </Badge>
                          {role !== 'technician' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-6 text-muted-foreground hover:text-alert-overdue shrink-0"
                              disabled={deletingHistoryId === item.id}
                              onClick={(e) => { e.stopPropagation(); requestDelete('service record', () => handleDeleteHistoryItem(item)) }}
                            >
                              {deletingHistoryId === item.id
                                ? <Loader2 className="size-3 animate-spin" />
                                : <Trash2 className="size-3" />
                              }
                            </Button>
                          )}
                        </div>
                      </div>
                      {item.technicianName && (
                        <div className="flex items-center gap-1.5 mt-1">
                          <div className="flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-bold text-muted-foreground">
                            {item.technicianName.charAt(0)}
                          </div>
                          <p className="text-xs text-muted-foreground">{item.technicianName}</p>
                        </div>
                      )}
                      {item.notes && (
                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed line-clamp-2 italic">
                          &quot;{item.notes}&quot;
                        </p>
                      )}
                      {item.items && item.items.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {item.items.slice(0, 3).map((it, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1 text-[11px] bg-muted rounded px-1.5 py-0.5">
                              <PackageOpen className="size-2.5 text-muted-foreground shrink-0" />
                              <span className="font-medium">{it.name}</span>
                              <span className="text-muted-foreground">×{it.qty}</span>
                            </span>
                          ))}
                          {item.items.length > 3 && (
                            <span className="text-[11px] text-muted-foreground px-1">+{item.items.length - 3} more</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

      </div>

      {/* ════════════════════════════════════════════════════════════════
          MODALS & DIALOGS
      ════════════════════════════════════════════════════════════════ */}

      {currentOrgId && (
        <AddCustomerModal
          open={editModalOpen}
          onOpenChange={setEditModalOpen}
          editingCustomer={customer}
          userId={user?.id ?? ''}
          orgId={currentOrgId}
          onSuccess={() => {
            setEditModalOpen(false)
            loadCustomerDetails()
          }}
        />
      )}

      {/* ── History Detail Dialog ── */}
      <Dialog open={historyDetailOpen} onOpenChange={setHistoryDetailOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto p-0">
          {/* Sticky header */}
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

              {/* Meta: date, technician, source */}
              <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-border">
                <Badge variant="outline" className="text-xs font-normal">
                  {getSourceBadgeLabel(selectedHistoryItem.source)}
                </Badge>
                <span className="text-sm text-muted-foreground">
                  {selectedHistoryItem.completedDate
                    ? new Date(selectedHistoryItem.completedDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
                    : 'Date unknown'}
                </span>
                {selectedHistoryItem.technicianName && (
                  <>
                    <span className="text-muted-foreground/40">·</span>
                    <div className="flex items-center gap-1.5">
                      <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-bold text-muted-foreground">
                        {selectedHistoryItem.technicianName.charAt(0)}
                      </div>
                      <span className="text-sm font-medium text-foreground">{selectedHistoryItem.technicianName}</span>
                    </div>
                  </>
                )}
                {selectedHistoryItem.status && (
                  <>
                    <span className="text-muted-foreground/40">·</span>
                    {getServiceStatusBadge(selectedHistoryItem.status)}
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

              {/* Empty state */}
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

          {/* Sticky footer */}
          <div className="sticky bottom-0 bg-background border-t border-border px-6 py-4 flex justify-end">
            <Button variant="outline" onClick={() => setHistoryDetailOpen(false)}>Close</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Photo lightbox ── */}
      <Dialog open={!!photoModalUrl} onOpenChange={(open) => !open && setPhotoModalUrl(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Completed Work Photo</DialogTitle></DialogHeader>
          {photoModalUrl && (
            <img src={photoModalUrl} alt="Full-size completed work" className="max-h-[70vh] w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>

      {/* ── Mobile FAB ── */}
      <button
        onClick={() => setFabOpen(true)}
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-50 md:hidden flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95"
        aria-label="Create document"
      >
        <Plus className="size-6" />
      </button>

      {/* ── Create dialog ── */}
      <Dialog open={fabOpen} onOpenChange={setFabOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Create New Document</DialogTitle>
            <DialogDescription>
              {customer?.name
                ? `For ${customer.name} — details will be auto-filled.`
                : "Choose what you want to create."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 py-2">
            <button
              onClick={() => {
                const p = new URLSearchParams()
                if (customer?.name)    p.set("client_name",    customer.name)
                if (customer?.address) p.set("client_address", customer.address)
                setFabOpen(false)
                router.push(`/quotations/new?${p.toString()}`)
              }}
              className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <div className="flex size-11 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-900/40">
                <FileText className="size-5 text-blue-600 dark:text-blue-400" />
              </div>
              <span>Quotation</span>
            </button>

            <button
              onClick={() => {
                const p = new URLSearchParams()
                if (customer?.name)    p.set("client_name",    customer.name)
                if (customer?.address) p.set("client_address", customer.address)
                setFabOpen(false)
                router.push(`/invoices/new?${p.toString()}`)
              }}
              className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <div className="flex size-11 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40">
                <Banknote className="size-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <span>Invoice</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── STEP 1: Technician Picker ── */}
      <Dialog open={techPickerOpen} onOpenChange={setTechPickerOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HardHat className="size-5 text-primary" />
              Select Technician
            </DialogTitle>
            <DialogDescription>
              {customer?.name
                ? `Pick who will handle this job for ${customer.name}.`
                : 'Pick a technician to assign this job to.'}
            </DialogDescription>
          </DialogHeader>

          {loadingTechnicians ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : technicians.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
              <HardHat className="size-8 opacity-30" />
              <p className="text-sm">No technicians found. Add technicians first.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-72 overflow-y-auto py-1 pr-1">
              {technicians.map((tech) => (
                <button
                  key={tech.id}
                  type="button"
                  onClick={() => handleSelectTechnician(tech.id)}
                  className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 border border-primary/20">
                    <span className="text-sm font-bold text-primary leading-none">
                      {tech.name.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{tech.name}</p>
                    {tech.phone && (
                      <p className="text-xs text-muted-foreground truncate">{tech.phone}</p>
                    )}
                  </div>
                  <span
                    className={[
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium border',
                      tech.status === 'available'
                        ? 'bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400'
                        : tech.status === 'busy'
                        ? 'bg-yellow-100 text-yellow-700 border-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-400'
                        : 'bg-muted text-muted-foreground border-border',
                    ].join(' ')}
                  >
                    {tech.status ?? 'unknown'}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button variant="outline" size="sm" onClick={() => setTechPickerOpen(false)}>
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── STEP 2: Job Details Modal ── */}
      {user && currentOrgId && selectedTechnicianId && (
        <AddTechnicianJobModal
          open={assignJobModalOpen}
          onOpenChange={(open) => {
            setAssignJobModalOpen(open)
            if (!open) setSelectedTechnicianId(null)
          }}
          onSuccess={() => {
            setAssignJobModalOpen(false)
            setSelectedTechnicianId(null)
            toast.success('Job assigned successfully!')
          }}
          technicianId={selectedTechnicianId}
          orgId={currentOrgId}
          userId={user.id}
          customerId={customerId}
        />
      )}

      {/* ── Confirm Delete Dialog ── */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="size-4 text-alert-overdue" />
              Delete {confirmLabel}?
            </DialogTitle>
            <DialogDescription>
              This action cannot be undone. The {confirmLabel} will be permanently removed.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              className="gap-1.5"
            >
              <Trash2 className="size-3.5" />
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </DashboardLayout>
  )
}