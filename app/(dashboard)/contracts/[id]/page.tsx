"use client"

import { useEffect, useState } from "react"
import { useRouter, useParams } from "next/navigation"
import Link from "next/link"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { supabase, type Contract, type Customer, type ServiceHistory, type Technician, type CompanyProfile, getDaysUntilService, formatServiceFrequency } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { ArrowLeft, FileText, Phone, MapPin, Calendar, CalendarDays, CalendarRange, DollarSign, StickyNote, Wrench, ArrowUpRight, MessageSquare, PhoneCall, Clock, RefreshCw, UserPlus, AlertTriangle, CheckCircle2, Timer, Download, Share2, Loader2, Banknote, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { WHATSAPP_LANGUAGES, DEFAULT_WHATSAPP_LANGUAGE, normalizeWhatsAppLanguage, buildReminderMessage, type WhatsAppLanguage } from "@/lib/whatsapp-messages"
import { MarkCompleteModal } from "@/components/mark-complete-modal"
import { AssignTechnicianModal } from "@/components/assign-technician-modal"
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { renderSingleLogoHeader } from "@/lib/pdf-header-utils"

// ── Extended contract type with payment fields ──────────────────────────────
interface ContractDisplay extends Contract {
  daysUntilService: number
  endDate: string | null
  customerName: string
  payment_frequency_months?: number | null
  payment_installment_amount?: number | null
  icr_no?: string | null
}

interface ServiceRecord extends ServiceHistory {
  technicianName: string
}

// ── Payment record type ──────────────────────────────────────────────────────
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

const PAYMENT_MODES = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'cheque', label: 'Cheque' },
]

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
  if (days === 0) return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Today Servicing</Badge>
  if (days <= 3) return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Upcoming</Badge>
  if (status === "active") return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20">Active</Badge>
  return <Badge variant="outline">{status}</Badge>
}

function getServiceStatusBadge(status: string) {
  switch (status) {
    case "completed": return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20">Completed</Badge>
    case "partial": return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Partial</Badge>
    case "cancelled": return <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20">Cancelled</Badge>
    default: return <Badge variant="outline">{status}</Badge>
  }
}

function getMobileServiceBadge(status: string) {
  switch (status) {
    case "completed": return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20 text-[11px] px-1.5 py-0">Completed</Badge>
    case "partial": return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20 text-[11px] px-1.5 py-0">Partial</Badge>
    case "cancelled": return <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20 text-[11px] px-1.5 py-0">Cancelled</Badge>
    default: return <Badge variant="outline" className="text-[11px] px-1.5 py-0">{status}</Badge>
  }
}

// ── Calculate next expected payment date ─────────────────────────────────────
function getNextPaymentDate(
  payments: ContractPayment[],
  frequencyMonths: number | null | undefined,
  contractStartDate: string | null | undefined
): string | null {
  if (!frequencyMonths) return null
  const baseDate = payments.length > 0
    ? payments.slice().sort((a, b) => b.payment_date.localeCompare(a.payment_date))[0].payment_date
    : contractStartDate
  if (!baseDate) return null
  const d = new Date(baseDate)
  d.setMonth(d.getMonth() + frequencyMonths)
  return d.toISOString().split('T')[0]
}

export default function ContractDetailPage() {
  const router = useRouter()
  const params = useParams()
  const { user, role } = useAuth()
  const isAdmin = role === "admin"
  const isTechnician = role === "technician"
  const contractId = params.id as string

  const [contract, setContract] = useState<ContractDisplay | null>(null)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [serviceHistory, setServiceHistory] = useState<ServiceRecord[]>([])
  const [profile, setProfile] = useState<CompanyProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [senderName, setSenderName] = useState<string>("")
  const [langDialogOpen, setLangDialogOpen] = useState(false)
  const [defaultLang, setDefaultLang] = useState<WhatsAppLanguage>(DEFAULT_WHATSAPP_LANGUAGE)
  const [selectedLang, setSelectedLang] = useState<WhatsAppLanguage>(DEFAULT_WHATSAPP_LANGUAGE)
  const [renewModalOpen, setRenewModalOpen] = useState(false)
  const [assignModalOpen, setAssignModalOpen] = useState(false)
  const [generatingPdf, setGeneratingPdf] = useState(false)
  const [sharingPdf, setSharingPdf] = useState(false)

  // ⭐ Assigned technician name (resolved from pending technician_jobs row)
  const [assignedTechnicianName, setAssignedTechnicianName] = useState<string | null>(null)

  // ── Payment state ──────────────────────────────────────────────────────────
  const [payments, setPayments] = useState<ContractPayment[]>([])
  const [paymentModalOpen, setPaymentModalOpen] = useState(false)
  const [savingPayment, setSavingPayment] = useState(false)
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null)
  const [paymentForm, setPaymentForm] = useState({
    payment_date: new Date().toISOString().split('T')[0],
    amount: '',
    payment_mode: 'cash',
    notes: '',
  })
  const [paymentErrors, setPaymentErrors] = useState<Record<string, string>>({})

  // ── Service history delete state ───────────────────────────────────────────
  const [deletingServiceHistoryId, setDeletingServiceHistoryId] = useState<string | null>(null)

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
    const loadSenderName = async () => {
      if (!user?.id) return
      try {
        const { data } = await supabase
          .from('profiles')
          .select('company_name, full_name')
          .eq('id', user.id)
          .single()
        if (data) {
          setSenderName(data.company_name || data.full_name || "")
        }
      } catch {
        // silently fail
      }
    }
    loadSenderName()
  }, [user?.id])

  useEffect(() => {
    const loadWhatsAppLanguage = async () => {
      if (!user?.id) return
      try {
        const { data } = await supabase
          .from('profiles')
          .select('whatsapp_language')
          .eq('id', user.id)
          .single()
        const lang = normalizeWhatsAppLanguage(data?.whatsapp_language)
        setDefaultLang(lang)
        setSelectedLang(lang)
      } catch {
        // silently fail, English stays as default
      }
    }
    loadWhatsAppLanguage()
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
    if (currentOrgId && contractId) loadContractDetails()
  }, [currentOrgId, contractId])

  const loadContractDetails = async () => {
    try {
      if (!currentOrgId) return

      const { data: contractData, error: contractError } = await supabase
        .from('contracts').select('*').eq('id', contractId).eq('org_id', currentOrgId).single()

      if (contractError) throw contractError
      if (!contractData) {
        toast.error('Contract not found')
        router.push('/contracts')
        return
      }

      const { data: customerData, error: customerError } = await supabase
        .from('customers').select('*').eq('id', contractData.customer_id).eq('org_id', currentOrgId).single()

      if (customerError) console.error('Failed to fetch customer:', customerError)

      const daysUntilService = getDaysUntilService(contractData.next_service_date)
      const endDate = contractData.contract_type === 'old'
        ? (contractData.end_date || null)
        : getContractEndDate(contractData.start_date, contractData.duration_years)

      setCustomer(customerData as Customer)
      setContract({ ...contractData as Contract, daysUntilService, endDate, customerName: customerData?.name || 'Unknown' } as ContractDisplay)

      const { data: historyData, error: historyError } = await supabase
        .from('service_history').select('*').eq('contract_id', contractId).eq('org_id', currentOrgId)

      if (historyError) throw historyError

      const { data: techniciansData } = await supabase
        .from('technicians').select('*').eq('org_id', currentOrgId)

      const historyWithTechnicianNames = (historyData as ServiceHistory[])?.map(record => {
        const technician = (techniciansData as Technician[])?.find(t => t.id === record.technician_id)
        return { ...record, technicianName: technician?.name || 'Unknown' }
      }) || []

      setServiceHistory(historyWithTechnicianNames)

      // ── Resolve ASSIGNED (current) technician name ──────────────────────
      const assignedTechIdFromContract =
        (contractData as any).technician_id ??
        (contractData as any).assigned_technician_id ??
        null

      let resolvedName: string | null = null
      let resolvedId: string | null = null

      // Priority 1
      if (assignedTechIdFromContract) {
        const tech = (techniciansData as Technician[])?.find(t => t.id === assignedTechIdFromContract)
        if (tech?.name) {
          resolvedName = tech.name
          resolvedId = tech.id
        }
      }

      // Priority 2 — latest pending technician_jobs row
      if (!resolvedName) {
        const { data: latestPendingJob } = await supabase
          .from('technician_jobs')
          .select('technician_id, created_at, status')
          .eq('org_id', currentOrgId)
          .eq('contract_id', contractId)
          .eq('status', 'pending')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (latestPendingJob?.technician_id) {
          const tech = (techniciansData as Technician[])?.find(t => t.id === latestPendingJob.technician_id)
          if (tech?.name) {
            resolvedName = tech.name
            resolvedId = tech.id
          }
        }
      }

      // Priority 3 — most recent service record
      if (!resolvedName && historyWithTechnicianNames.length > 0) {
        const latest = historyWithTechnicianNames
          .slice()
          .sort((a, b) => String(b.service_date || "").localeCompare(String(a.service_date || "")))[0]
        if (latest?.technicianName && latest.technicianName !== 'Unknown') {
          resolvedName = latest.technicianName
          resolvedId = latest.technician_id || null
        }
      }

      setAssignedTechnicianName(resolvedName)

      // ── Load payments ──────────────────────────────────────────────────────
      const { data: paymentsData, error: paymentsError } = await supabase
        .from('contract_payments')
        .select('*')
        .eq('contract_id', contractId)
        .eq('org_id', currentOrgId)
        .order('payment_date', { ascending: false })

      if (!paymentsError && paymentsData) {
        setPayments(paymentsData as ContractPayment[])
      }
    } catch (error) {
      console.error('Error loading contract details:', error)
      toast.error('Failed to load contract details')
    } finally {
      setLoading(false)
    }
  }

  // ── Payment handlers ────────────────────────────────────────────────────────
  const openPaymentModal = () => {
    setPaymentForm({
      payment_date: new Date().toISOString().split('T')[0],
      amount: contract?.payment_installment_amount?.toString() ?? '',
      payment_mode: 'cash',
      notes: '',
    })
    setPaymentErrors({})
    setPaymentModalOpen(true)
  }

  const validatePaymentForm = () => {
    const errs: Record<string, string> = {}
    if (!paymentForm.payment_date) errs.payment_date = 'Date is required'
    if (!paymentForm.amount || parseFloat(paymentForm.amount) <= 0) errs.amount = 'Enter a valid amount'
    setPaymentErrors(errs)
    return Object.keys(errs).length === 0
  }

  const handleSavePayment = async () => {
    if (!validatePaymentForm() || !currentOrgId || !user?.id) return
    setSavingPayment(true)
    try {
      const { data, error } = await supabase
        .from('contract_payments')
        .insert([{
          contract_id: contractId,
          org_id: currentOrgId,
          payment_date: paymentForm.payment_date,
          amount: parseFloat(paymentForm.amount),
          payment_mode: paymentForm.payment_mode,
          notes: paymentForm.notes.trim() || null,
          created_by: user.id,
        }])
        .select()
      if (error) throw error
      setPayments(prev => [data[0] as ContractPayment, ...prev])
      toast.success('Payment recorded')
      setPaymentModalOpen(false)
    } catch (err) {
      console.error('Error saving payment:', err)
      toast.error('Failed to save payment')
    } finally {
      setSavingPayment(false)
    }
  }

  const handleDeletePayment = async (paymentId: string) => {
    if (!currentOrgId) return
    setDeletingPaymentId(paymentId)
    try {
      const { error } = await supabase
        .from('contract_payments')
        .delete()
        .eq('id', paymentId)
        .eq('org_id', currentOrgId)
      if (error) throw error
      setPayments(prev => prev.filter(p => p.id !== paymentId))
      toast.success('Payment removed')
    } catch (err) {
      console.error('Error deleting payment:', err)
      toast.error('Failed to remove payment')
    } finally {
      setDeletingPaymentId(null)
    }
  }

  // ── Service history delete handler ─────────────────────────────────────────
  const handleDeleteServiceHistory = async (recordId: string) => {
    if (!currentOrgId) return
    setDeletingServiceHistoryId(recordId)
    try {
      const { error } = await supabase
        .from('service_history')
        .delete()
        .eq('id', recordId)
        .eq('org_id', currentOrgId)
      if (error) throw error
      setServiceHistory(prev => prev.filter(r => r.id !== recordId))
      toast.success('Service record deleted')
    } catch (err) {
      console.error('Error deleting service record:', err)
      toast.error('Failed to delete service record')
    } finally {
      setDeletingServiceHistoryId(null)
    }
  }

  // ── WhatsApp ────────────────────────────────────────────────────────────────
  const handleSendWhatsApp = () => {
    if (!contract || !customer) return
    const rawPhone = customer.phone?.trim()
    if (!rawPhone) {
      toast.error("No phone number found for this customer")
      return
    }
    setSelectedLang(defaultLang)
    setLangDialogOpen(true)
  }

  const sendWhatsAppInLanguage = (lang: WhatsAppLanguage) => {
    if (!contract || !customer) return
    const rawPhone = customer.phone?.trim()
    if (!rawPhone) {
      toast.error("No phone number found for this customer")
      return
    }
    let phone = rawPhone.replace(/[\s\-().]/g, '')
    if (phone.startsWith('0')) phone = '91' + phone.slice(1)
    if (!phone.startsWith('+')) phone = phone.startsWith('91') ? phone : '91' + phone
    phone = phone.replace(/^\+/, '')
    const message = buildReminderMessage({
      lang,
      days: contract.daysUntilService,
      customerName: contract.customerName,
      contractName: contract.contract_name,
      senderName,
      lastService: formatDate(contract.start_date),
      nextService: formatDate(contract.next_service_date),
    })
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    window.open(url, '_blank')
    setLangDialogOpen(false)
  }

  // ── PDF ─────────────────────────────────────────────────────────────────────
  const buildContractReportPdf = async (): Promise<{ doc: jsPDF; filename: string } | null> => {
    if (!contract) return null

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

    const frequencyLabel = formatServiceFrequency(contract.frequency_days || 30)
    const sortedHistory = serviceHistory.slice().sort((a, b) =>
      String(b.service_date || "").localeCompare(String(a.service_date || ""))
    )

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
      doc.text("CONTRACT SERVICE REPORT", pageW - margin, y, { align: "right" })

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
        head: [["CONTRACT & CUSTOMER DETAILS", ""]],
        body: [
          ["Contract Name", safeStr(contract.contract_name)],
          ["ICR No.", contract.icr_no ?? "—"],
          ["Customer", safeStr(contract.customerName)],
          ["Phone", safeStr(customer?.phone)],
          ["Location", safeStr(contract.location)],
          ["Frequency", frequencyLabel],
          ["Price", contract.contracts_price != null ? `Rs. ${Number(contract.contracts_price).toLocaleString("en-IN")}` : "—"],
          ["Status", contract.status],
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

      autoTable(doc, {
        startY: y,
        head: [["LAST SERVICE", "NEXT SERVICE", "CONTRACT END"]],
        body: [[
          formatDate(contract.start_date),
          formatDate(contract.next_service_date),
          formatDate(contract.endDate),
        ]],
        theme: "grid",
        headStyles: { fillColor: [tr, tg, tb], textColor: 255, fontSize: 9, fontStyle: "bold", halign: "center" },
        bodyStyles: { fontSize: 9, textColor: [40, 40, 40], halign: "center" },
        margin: { left: margin, right: margin },
      })
      y = (doc as any).lastAutoTable.finalY + 6

      if (contract.notes) {
        doc.setFontSize(9)
        doc.setFont("helvetica", "bold")
        doc.setTextColor(tr, tg, tb)
        doc.text("NOTES", margin, y)
        y += 4
        doc.setFont("helvetica", "normal")
        doc.setTextColor(80, 80, 80)
        const lines = doc.splitTextToSize(String(contract.notes), pageW - 2 * margin)
        doc.text(lines, margin, y)
        y += lines.length * 4 + 4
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
        doc.text("No service records for this contract yet.", margin, y)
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
      doc.text(safeStr(profile?.company_name || senderName), pageW - margin, sigY + 3.5, { align: "right" })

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

    const safeName = (contract.contract_name || "contract").replace(/[^a-z0-9]/gi, "_")
    return { doc, filename: `Contract-Report-${safeName}.pdf` }
  }

  const handleDownloadPdf = async () => {
    setGeneratingPdf(true)
    try {
      const result = await buildContractReportPdf()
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
      const result = await buildContractReportPdf()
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
          title: `Contract Report — ${contract?.contract_name ?? ""}`,
          text: `Service report for ${contract?.customerName ?? ""}`,
        })
      } else {
        doc.save(filename)
        const waText = encodeURIComponent(
          `Hi, please find the service report for *${contract?.contract_name ?? ""}*.\nCustomer: ${contract?.customerName ?? ""}\n\nRegards,\n${profile?.company_name ?? senderName ?? ""}`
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

  // ── Loading skeleton ────────────────────────────────────────────────────────
  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex flex-col gap-6 pb-20 md:pb-0">
          <div className="flex items-center gap-4">
            <div className="size-9 rounded-md bg-muted animate-pulse shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-6 bg-muted rounded w-1/2 animate-pulse" />
              <div className="h-4 bg-muted rounded w-1/4 animate-pulse" />
            </div>
          </div>
          <div className="h-20 rounded-xl bg-muted animate-pulse" />
          <div className="rounded-xl border bg-card p-6 space-y-4 animate-pulse">
            {[1,2,3,4,5,6].map(i => (
              <div key={i} className="flex items-center gap-3">
                <div className="size-4 rounded bg-muted shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 bg-muted rounded w-1/4" />
                  <div className="h-4 bg-muted rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </DashboardLayout>
    )
  }

  if (!contract) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
          <div className="flex size-16 items-center justify-center rounded-full bg-muted">
            <FileText className="size-7 text-muted-foreground" />
          </div>
          <div>
            <p className="font-semibold text-foreground">Contract not found</p>
            <p className="text-sm text-muted-foreground mt-1">This contract may have been deleted or you don't have access.</p>
          </div>
          <Button onClick={() => router.push('/contracts')} variant="outline" size="sm">
            <ArrowLeft className="mr-2 size-4" /> Back to Contracts
          </Button>
        </div>
      </DashboardLayout>
    )
  }

  const frequencyLabel = formatServiceFrequency(contract.frequency_days)
  const days = contract.daysUntilService
  const isOverdue = days < 0
  const isDueToday = days === 0
  const isUpcoming = days > 0 && days <= 3
  const isActive = !isOverdue && !isDueToday && !isUpcoming

  const bannerConfig = isOverdue
    ? { bg: "bg-alert-overdue/10 border-alert-overdue/20", icon: <AlertTriangle className="size-5 text-alert-overdue shrink-0" />, text: `Service overdue by ${Math.abs(days)} day${Math.abs(days) !== 1 ? 's' : ''}`, sub: "Contact the customer immediately", accent: "text-alert-overdue" }
    : isDueToday
    ? { bg: "bg-alert-due-today/10 border-alert-due-today/20", icon: <Timer className="size-5 text-alert-due-today shrink-0" />, text: "Service due today", sub: `Scheduled for ${formatDate(contract.next_service_date)}`, accent: "text-alert-due-today" }
    : isUpcoming
    ? { bg: "bg-alert-due-today/10 border-alert-due-today/20", icon: <Clock className="size-5 text-alert-due-today shrink-0" />, text: `Service in ${days} day${days !== 1 ? 's' : ''}`, sub: `Scheduled for ${formatDate(contract.next_service_date)}`, accent: "text-alert-due-today" }
    : { bg: "bg-alert-success/10 border-alert-success/20", icon: <CheckCircle2 className="size-5 text-alert-success shrink-0" />, text: `Next service in ${days} days`, sub: `Scheduled for ${formatDate(contract.next_service_date)}`, accent: "text-alert-success" }

  // ── Payment derived values ──────────────────────────────────────────────────
  const totalReceived = payments.reduce((sum, p) => sum + Number(p.amount), 0)
  const totalValue = Number(contract.contracts_price ?? 0)
  const outstanding = totalValue - totalReceived
  const nextPaymentDate = getNextPaymentDate(payments, contract.payment_frequency_months, contract.start_date)
  const paymentPercent = totalValue > 0 ? Math.min(100, Math.round((totalReceived / totalValue) * 100)) : 0

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-5 pb-40 md:pb-6">

        {/* ── Page Header ── */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Button variant="ghost" size="icon" onClick={() => router.push('/contracts')} className="size-9 shrink-0 mt-0.5">
              <ArrowLeft className="size-4" />
              <span className="sr-only">Back</span>
            </Button>
            <div className="min-w-0">
              <h1 className="text-xl md:text-2xl font-bold text-foreground leading-tight truncate">
                {contract.contract_name}
              </h1>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <p className="text-sm text-muted-foreground truncate">{contract.customerName}</p>
                {contract.icr_no && (
                  <>
                    <span className="text-muted-foreground/40">·</span>
                    <span className="text-xs font-mono text-muted-foreground">{contract.icr_no}</span>
                  </>
                )}
                <span className="text-muted-foreground/40">·</span>
                {getStatusBadge(days, contract.status)}
              </div>
            </div>
          </div>

          {/* Desktop actions in header */}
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
            {customer?.phone && (
              <a href={`tel:${customer.phone}`}>
                <Button variant="outline" size="sm" className="gap-1.5">
                  <PhoneCall className="size-4" />
                  Call
                </Button>
              </a>
            )}
            {customer?.phone && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleSendWhatsApp}
                className="gap-1.5 border-[#25D366] text-[#25D366] hover:bg-[#25D366]/10"
              >
                <MessageSquare className="size-4" />
                Remind
              </Button>
            )}
            {!isTechnician && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setAssignModalOpen(true)}
              >
                <UserPlus className="size-4" />
                Assign
              </Button>
            )}
            {!isTechnician && (
              <Button
                size="sm"
                className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                onClick={() => setRenewModalOpen(true)}
              >
                <RefreshCw className="size-4" />
                Renew
              </Button>
            )}
          </div>
        </div>

        {/* ── Service countdown banner ── */}
        <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${bannerConfig.bg}`}>
          {bannerConfig.icon}
          <div className="min-w-0 flex-1">
            <p className={`font-semibold text-sm ${bannerConfig.accent}`}>{bannerConfig.text}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{bannerConfig.sub}</p>
          </div>
          {customer?.phone && (
            <Button
              size="sm"
              onClick={handleSendWhatsApp}
              className="md:hidden shrink-0 bg-[#25D366] text-white hover:bg-[#25D366]/90 h-8 px-3 gap-1.5 text-xs"
            >
              <MessageSquare className="size-3.5" />
              Remind
            </Button>
          )}
        </div>

        {/* ── Mobile quick-action buttons ── */}
        <div className="flex gap-2 md:hidden">
          {customer?.phone && (
            <a href={`tel:${customer.phone}`} className="flex-1">
              <Button variant="outline" className="w-full gap-1.5 h-10 text-xs">
                <PhoneCall className="size-3.5" />
                Call
              </Button>
            </a>
          )}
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
          {!isTechnician && (
            <Button
              variant="outline"
              className="flex-1 gap-1.5 h-10 text-xs"
              onClick={() => setAssignModalOpen(true)}
            >
              <UserPlus className="size-3.5" />
              Assign
            </Button>
          )}
        </div>

        {/* ── Contract Information Card ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10">
                <FileText className="size-4 text-primary" />
              </span>
              Contract Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">

            {/* Section: Customer */}
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-3">Customer</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                    <Phone className="size-3.5 text-muted-foreground" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Customer</p>
                    <div className="flex items-center gap-1.5">
                      <p className="font-medium text-foreground truncate">{contract.customerName}</p>
                      {customer && (
                        <Link href={`/customers/${customer.id}`}>
                          <Button variant="ghost" size="icon" className="size-6 text-muted-foreground hover:text-primary shrink-0">
                            <ArrowUpRight className="size-3.5" />
                          </Button>
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
                {customer?.phone && (
                  <div className="flex items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <PhoneCall className="size-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Phone</p>
                      <a href={`tel:${customer.phone}`} className="font-medium text-primary hover:underline">
                        {customer.phone}
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-border" />

            {/* Section: Dates */}
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-3">Service Dates</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="flex items-start gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <CalendarDays className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Last Service</p>
                    <p className="font-medium text-foreground text-sm">{formatDate(contract.start_date)}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className={`flex size-8 shrink-0 items-center justify-center rounded-lg mt-0.5 ${isOverdue ? 'bg-alert-overdue/10' : isDueToday || isUpcoming ? 'bg-alert-due-today/10' : 'bg-muted'}`}>
                    <Calendar className={`size-3.5 ${isOverdue ? 'text-alert-overdue' : isDueToday || isUpcoming ? 'text-alert-due-today' : 'text-muted-foreground'}`} />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Next Service</p>
                    <p className={`font-medium text-sm ${isOverdue ? 'text-alert-overdue' : isDueToday || isUpcoming ? 'text-alert-due-today' : 'text-foreground'}`}>
                      {formatDate(contract.next_service_date)}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 col-span-2 sm:col-span-1">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <CalendarRange className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Contract End</p>
                    <p className="font-medium text-foreground text-sm">{formatDate(contract.endDate)}</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-border" />

            {/* Section: Contract Details */}
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-3">Contract Details</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="flex items-start gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <RefreshCw className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Frequency</p>
                    <p className="font-medium text-foreground text-sm">{frequencyLabel}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <DollarSign className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Price</p>
                    <p className="font-medium text-foreground text-sm">
                      {contract.contracts_price != null
                        ? `₹${contract.contracts_price.toLocaleString('en-IN')}`
                        : '—'}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 col-span-2 sm:col-span-1">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <FileText className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Status</p>
                    <div className="mt-0.5">{getStatusBadge(days, contract.status)}</div>
                  </div>
                </div>
              </div>

              {/* ICR No. — always visible */}
              <div className="mt-3 flex items-start gap-2.5">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                  <FileText className="size-3.5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">ICR No.</p>
                  <p className="font-medium text-foreground text-sm">{contract.icr_no ?? '—'}</p>
                </div>
              </div>
            </div>

            {/* Section: Assigned Technician */}
            {assignedTechnicianName && (
              <>
                <div className="border-t border-border" />
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 mt-0.5">
                    <Wrench className="size-3.5 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Assigned Technician</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-[10px] font-semibold">
                        {assignedTechnicianName.charAt(0).toUpperCase()}
                      </div>
                      <p className="font-medium text-foreground text-sm truncate">{assignedTechnicianName}</p>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Section: Location (if present) */}
            {contract.location && (
              <>
                <div className="border-t border-border" />
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <MapPin className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Location</p>
                    <p className="font-medium text-foreground text-sm">{contract.location}</p>
                  </div>
                </div>
              </>
            )}

            {/* Section: Notes (if present) */}
            {contract.notes && (
              <>
                <div className="border-t border-border" />
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                    <StickyNote className="size-3.5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Notes</p>
                    <p className="font-medium text-foreground text-sm whitespace-pre-wrap">{contract.notes}</p>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* ═══════════════════════════════════════════════════════════════════
            ── PAYMENT TRACKING SECTION ──
        ═══════════════════════════════════════════════════════════════════ */}

        {/* ── Payment Summary Card ── */}
        {(contract.contracts_price != null || payments.length > 0 || contract.payment_frequency_months) && (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10">
                    <Banknote className="size-4 text-primary" />
                  </span>
                  Payment Summary
                </CardTitle>
                {!isTechnician && (
                  <Button size="sm" onClick={openPaymentModal} className="gap-1.5 h-8">
                    <Plus className="size-3.5" />
                    Record Payment
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">

              {/* Total / Received / Outstanding */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-muted/50 px-3 py-2.5 text-center">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-1">Total Value</p>
                  <p className="font-semibold text-foreground text-sm">
                    {contract.contracts_price != null ? `₹${Number(contract.contracts_price).toLocaleString('en-IN')}` : '—'}
                  </p>
                </div>
                <div className="rounded-lg bg-alert-success/10 px-3 py-2.5 text-center">
                  <p className="text-[10px] text-alert-success uppercase tracking-wide mb-1">Received</p>
                  <p className="font-semibold text-alert-success text-sm">₹{totalReceived.toLocaleString('en-IN')}</p>
                </div>
                <div className={`rounded-lg px-3 py-2.5 text-center ${outstanding > 0 ? 'bg-alert-overdue/10' : 'bg-muted/50'}`}>
                  <p className={`text-[10px] uppercase tracking-wide mb-1 ${outstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>Outstanding</p>
                  <p className={`font-semibold text-sm ${outstanding > 0 ? 'text-alert-overdue' : 'text-muted-foreground'}`}>
                    ₹{Math.max(0, outstanding).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>

              {/* Progress bar */}
              {contract.contracts_price != null && totalValue > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs text-muted-foreground">{paymentPercent}% collected</p>
                    <p className="text-xs text-muted-foreground">{payments.length} payment{payments.length !== 1 ? 's' : ''}</p>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${paymentPercent >= 100 ? 'bg-alert-success' : 'bg-primary'}`}
                      style={{ width: `${paymentPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Payment schedule info */}
              {contract.payment_frequency_months && (
                <div className="flex items-center justify-between rounded-lg border border-dashed border-border px-3 py-2.5">
                  <div>
                    <p className="text-xs text-muted-foreground">
                      Collect every <span className="font-medium text-foreground">{contract.payment_frequency_months} month{contract.payment_frequency_months !== 1 ? 's' : ''}</span>
                      {contract.payment_installment_amount != null && (
                        <> · <span className="font-medium text-foreground">₹{Number(contract.payment_installment_amount).toLocaleString('en-IN')}</span> per installment</>
                      )}
                    </p>
                    {nextPaymentDate && (
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Next due ~ <span className="font-medium text-foreground">{formatDate(nextPaymentDate)}</span>
                      </p>
                    )}
                  </div>
                  <Banknote className="size-4 text-muted-foreground shrink-0" />
                </div>
              )}

            </CardContent>
          </Card>
        )}

        {/* ── Payment History header ── */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <Banknote className="size-4 text-muted-foreground" />
              Payment History
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {payments.length} payment{payments.length !== 1 ? 's' : ''} recorded
            </p>
          </div>
          {!isTechnician && payments.length === 0 && (
            <Button size="sm" variant="outline" onClick={openPaymentModal} className="gap-1.5 h-8">
              <Plus className="size-3.5" />
              Record Payment
            </Button>
          )}
        </div>

        {/* ── DESKTOP: Payment History Table ── */}
        <Card className="hidden md:block -mt-2">
          <CardContent className="p-0">
            {payments.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
                <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                  <Banknote className="size-5 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground">No payments recorded yet</p>
                {!isTechnician && (
                  <Button size="sm" variant="outline" onClick={openPaymentModal} className="gap-1.5 mt-1">
                    <Plus className="size-3.5" />
                    Record first payment
                  </Button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="font-semibold text-foreground">Date</TableHead>
                      <TableHead className="font-semibold text-foreground">Amount</TableHead>
                      <TableHead className="font-semibold text-foreground">Mode</TableHead>
                      <TableHead className="font-semibold text-foreground max-w-[200px]">Notes</TableHead>
                      {!isTechnician && <TableHead className="w-10" />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payments.map((p, i) => (
                      <TableRow key={p.id} className={i % 2 === 0 ? "" : "bg-muted/20"}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <CalendarDays className="size-4 text-muted-foreground shrink-0" />
                            {formatDate(p.payment_date)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="font-semibold text-alert-success">
                            ₹{Number(p.amount).toLocaleString('en-IN')}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="capitalize text-xs">
                            {PAYMENT_MODES.find(m => m.value === p.payment_mode)?.label ?? p.payment_mode}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[200px]">
                          <span className="text-sm text-muted-foreground line-clamp-2">{p.notes || '—'}</span>
                        </TableCell>
                        {!isTechnician && (
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-alert-overdue"
                              disabled={deletingPaymentId === p.id}
                              onClick={() => requestDelete('payment', () => handleDeletePayment(p.id))}
                            >
                              {deletingPaymentId === p.id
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

        {/* ── MOBILE: Payment History — timeline ── */}
        <div className="md:hidden -mt-2">
          {payments.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-10 gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                <Banknote className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">No payments recorded yet</p>
              {!isTechnician && (
                <Button size="sm" variant="outline" onClick={openPaymentModal} className="gap-1.5 mt-1">
                  <Plus className="size-3.5" />
                  Record first payment
                </Button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border bg-card divide-y divide-border overflow-hidden">
              {payments.map((p) => (
                <div key={p.id} className="flex items-start gap-3 px-4 py-3.5">
                  <div className="flex flex-col items-center gap-1 shrink-0 mt-1">
                    <div className="size-2.5 rounded-full bg-alert-success" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-foreground">{formatDate(p.payment_date)}</p>
                      <span className="font-semibold text-alert-success text-sm shrink-0">
                        ₹{Number(p.amount).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between mt-0.5">
                      <Badge variant="outline" className="text-[11px] px-1.5 py-0 capitalize">
                        {PAYMENT_MODES.find(m => m.value === p.payment_mode)?.label ?? p.payment_mode}
                      </Badge>
                      {!isTechnician && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6 text-muted-foreground hover:text-alert-overdue -mr-1"
                          disabled={deletingPaymentId === p.id}
                          onClick={() => requestDelete('payment', () => handleDeletePayment(p.id))}
                        >
                          {deletingPaymentId === p.id
                            ? <Loader2 className="size-3 animate-spin" />
                            : <Trash2 className="size-3" />
                          }
                        </Button>
                      )}
                    </div>
                    {p.notes && (
                      <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed line-clamp-2 italic">
                        "{p.notes}"
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ═══════════════════════════════════════════════════════════════════
            ── SERVICE HISTORY SECTION ──
        ═══════════════════════════════════════════════════════════════════ */}

        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <Wrench className="size-4 text-muted-foreground" />
              Service History
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {serviceHistory.length} record{serviceHistory.length !== 1 ? 's' : ''} for this contract
            </p>
          </div>
        </div>

        {/* ── DESKTOP: Service History Table ── */}
        <Card className="hidden md:block -mt-2">
          <CardContent className="p-0">
            {serviceHistory.length === 0 ? (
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
                      <TableHead className="font-semibold text-foreground">Technician</TableHead>
                      <TableHead className="font-semibold text-foreground">Status</TableHead>
                      <TableHead className="font-semibold text-foreground max-w-[240px]">Notes</TableHead>
                      {!isTechnician && <TableHead className="w-10" />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {serviceHistory.map((record, i) => (
                      <TableRow key={record.id} className={i % 2 === 0 ? "" : "bg-muted/20"}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <CalendarDays className="size-4 text-muted-foreground shrink-0" />
                            {formatDate(record.service_date)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                              {record.technicianName.charAt(0)}
                            </div>
                            {record.technicianName}
                          </div>
                        </TableCell>
                        <TableCell>{getServiceStatusBadge(record.status)}</TableCell>
                        <TableCell className="max-w-[240px]">
                          <span className="text-sm text-muted-foreground line-clamp-2">{record.notes || '—'}</span>
                        </TableCell>
                        {!isTechnician && (
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-alert-overdue"
                              disabled={deletingServiceHistoryId === record.id}
                              onClick={() => requestDelete('service record', () => handleDeleteServiceHistory(record.id))}
                            >
                              {deletingServiceHistoryId === record.id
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
          {serviceHistory.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-10 gap-3 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                <Wrench className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">No service records yet</p>
            </div>
          ) : (
            <div className="rounded-xl border bg-card divide-y divide-border overflow-hidden">
              {serviceHistory.map((record) => {
                const dotColor =
                  record.status === 'completed' ? 'bg-alert-success' :
                  record.status === 'partial' ? 'bg-alert-due-today' :
                  record.status === 'cancelled' ? 'bg-alert-overdue' : 'bg-muted-foreground'
                return (
                  <div key={record.id} className="flex items-start gap-3 px-4 py-3.5">
                    <div className="flex flex-col items-center gap-1 shrink-0 mt-1">
                      <div className={`size-2.5 rounded-full ${dotColor}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-foreground">{formatDate(record.service_date)}</p>
                        {getMobileServiceBadge(record.status)}
                      </div>
                      <div className="flex items-center justify-between mt-0.5">
                        <div className="flex items-center gap-1.5">
                          <div className="flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-bold text-muted-foreground">
                            {record.technicianName.charAt(0)}
                          </div>
                          <p className="text-xs text-muted-foreground">{record.technicianName}</p>
                        </div>
                        {!isTechnician && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-6 text-muted-foreground hover:text-alert-overdue -mr-1 shrink-0"
                            disabled={deletingServiceHistoryId === record.id}
                            onClick={() => requestDelete('service record', () => handleDeleteServiceHistory(record.id))}
                          >
                            {deletingServiceHistoryId === record.id
                              ? <Loader2 className="size-3 animate-spin" />
                              : <Trash2 className="size-3" />
                            }
                          </Button>
                        )}
                      </div>
                      {record.notes && (
                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed line-clamp-2 italic">
                          "{record.notes}"
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* ── MOBILE FAB — Renew Contract ── */}
        {!isTechnician && (
          <button
            className="fixed bottom-[80px] right-4 z-50 md:hidden flex items-center gap-2 bg-blue-600 text-white shadow-lg hover:shadow-xl active:scale-95 transition-all rounded-full px-5 py-3 text-sm font-medium disabled:opacity-60"
            onClick={() => setRenewModalOpen(true)}
            aria-label="Renew Contract"
          >
            <RefreshCw className="size-4" />
            Renew
          </button>
        )}

        {/* ── Renew Contract Modal ── */}
        <MarkCompleteModal
          open={renewModalOpen}
          onOpenChange={setRenewModalOpen}
          contract={contract}
          userId={user?.id ?? ""}
          orgId={currentOrgId ?? ""}
          customerId={contract?.customer_id}
          onSuccess={() => {
            setRenewModalOpen(false)
            loadContractDetails()
          }}
        />

        {/* ── Assign Technician Modal ── */}
        {currentOrgId && (
          <AssignTechnicianModal
            open={assignModalOpen}
            onOpenChange={setAssignModalOpen}
            contract={contract}
            orgId={currentOrgId}
            onSuccess={() => {
              setAssignModalOpen(false)
              loadContractDetails()
            }}
          />
        )}

        {/* ── Record Payment Modal ── */}
        <Dialog open={paymentModalOpen} onOpenChange={setPaymentModalOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Banknote className="size-4" />
                Record Payment
              </DialogTitle>
              <DialogDescription>
                Log a payment received from {contract.customerName}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">

              <div className="space-y-2">
                <Label htmlFor="pay-date">Payment Date <span className="text-red-500">*</span></Label>
                <Input
                  id="pay-date"
                  type="date"
                  value={paymentForm.payment_date}
                  onChange={(e) => setPaymentForm({ ...paymentForm, payment_date: e.target.value })}
                  className={paymentErrors.payment_date ? 'border-red-500' : ''}
                />
                {paymentErrors.payment_date && <p className="text-xs text-red-500">{paymentErrors.payment_date}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="pay-amount">Amount (₹) <span className="text-red-500">*</span></Label>
                <Input
                  id="pay-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="e.g., 2500"
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                  className={paymentErrors.amount ? 'border-red-500' : ''}
                />
                {paymentErrors.amount && <p className="text-xs text-red-500">{paymentErrors.amount}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="pay-mode">Payment Mode</Label>
                <Select
                  value={paymentForm.payment_mode}
                  onValueChange={(v) => setPaymentForm({ ...paymentForm, payment_mode: v })}
                >
                  <SelectTrigger id="pay-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_MODES.map(m => (
                      <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="pay-notes">Notes (Optional)</Label>
                <Textarea
                  id="pay-notes"
                  placeholder="e.g., post-dated cheque, partial payment..."
                  rows={2}
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                />
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setPaymentModalOpen(false)} disabled={savingPayment}>
                Cancel
              </Button>
              <Button onClick={handleSavePayment} disabled={savingPayment} className="gap-1.5">
                {savingPayment && <Loader2 className="size-4 animate-spin" />}
                Save Payment
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── Language selection dialog for WhatsApp message ── */}
        <Dialog open={langDialogOpen} onOpenChange={setLangDialogOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Select message language</DialogTitle>
              <DialogDescription>Choose the language for the WhatsApp message.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              {WHATSAPP_LANGUAGES.map(l => (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => setSelectedLang(l.value)}
                  className={`flex items-center justify-between px-4 py-3 rounded-md text-sm font-medium transition-colors ${
                    selectedLang === l.value
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-foreground hover:bg-secondary/80'
                  }`}
                >
                  <span>{l.native}</span>
                  {l.native !== l.label && <span className="text-xs opacity-80">{l.label}</span>}
                </button>
              ))}
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setLangDialogOpen(false)}>Cancel</Button>
              <Button
                onClick={() => sendWhatsAppInLanguage(selectedLang)}
                className="bg-[#25D366] text-white hover:bg-[#25D366]/90"
              >
                <MessageSquare className="mr-2 size-4" />
                Send
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      </div>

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
          <DialogFooter className="gap-2 sm:gap-0">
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
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </DashboardLayout>
  )
}
