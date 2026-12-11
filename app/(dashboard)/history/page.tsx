"use client"

import { useEffect, useState } from "react"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { supabase, type ServiceHistory, type Contract, type Technician, type Customer, type CompanyProfile } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { Search, Download, Calendar, CheckCircle2, XCircle, Clock, FileText, X } from "lucide-react"
import { ExportModal } from "@/components/export-modal"
import { COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS, complaintDisplayStatus, complaintHistoryDate, complaintHistoryNotes, complaintHistoryTitle, type Complaint, type ComplaintStatus } from "@/lib/complaints"
import { toast } from "sonner"

const MONTHS = [
  { value: 'all', label: 'All Months' },
  { value: '0', label: 'Jan' },
  { value: '1', label: 'Feb' },
  { value: '2', label: 'Mar' },
  { value: '3', label: 'Apr' },
  { value: '4', label: 'May' },
  { value: '5', label: 'Jun' },
  { value: '6', label: 'Jul' },
  { value: '7', label: 'Aug' },
  { value: '8', label: 'Sep' },
  { value: '9', label: 'Oct' },
  { value: '10', label: 'Nov' },
  { value: '11', label: 'Dec' },
]

interface ServiceRecord extends ServiceHistory {
  customerName: string
  contractName: string
  technicianName: string
  contractPrice: number | null
  source: 'service_history' | 'technician_job' | 'complaint'
}

function getStatusBadge(status: string) {
  switch (status) {
    case "completed":
      return (
        <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20">
          <CheckCircle2 className="mr-1 size-3" />
          Completed
        </Badge>
      )
    case "partial":
      return (
        <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">
          <Clock className="mr-1 size-3" />
          Partial
        </Badge>
      )
    case "cancelled":
      return (
        <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20">
          <XCircle className="mr-1 size-3" />
          Cancelled
        </Badge>
      )
    case "not_assigned":
    case "assigned":
    case "in_progress":
    case "resolved":
      // Complaint statuses
      return (
        <Badge variant="outline" className={COMPLAINT_STATUS_CLASSES[status as ComplaintStatus]}>
          {COMPLAINT_STATUS_LABELS[status as ComplaintStatus]}
        </Badge>
      )
    default:
      return null
  }
}

export default function ServiceHistoryPage() {
  const { user } = useAuth()
  const [serviceRecords, setServiceRecords] = useState<ServiceRecord[]>([])
  const [filteredRecords, setFilteredRecords] = useState<ServiceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState("")
  const [filterMonth, setFilterMonth] = useState("all")
  const [filterFromDate, setFilterFromDate] = useState("")
  const [filterToDate, setFilterToDate] = useState("")
  const [exportModalOpen, setExportModalOpen] = useState(false)

  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [profile, setProfile] = useState<CompanyProfile | null>(null)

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
            supabase
              .from("company_profile")
              .select("*")
              .eq("org_id", data.org_id)
              .single()
              .then(({ data: profileData }) => {
                if (profileData) setProfile(profileData as CompanyProfile)
              })
          }
        })
    }
  }, [user?.id])

  useEffect(() => {
    if (currentOrgId) {
      loadServiceHistory()
    }
  }, [currentOrgId])

  const loadServiceHistory = async () => {
    try {
      if (!currentOrgId) return

      const { data: historyData } = await supabase
        .from('service_history')
        .select('*')
        .eq('org_id', currentOrgId)

      const { data: contractsData } = await supabase
        .from('contracts')
        .select('*')
        .eq('org_id', currentOrgId)

      const { data: techniciansData } = await supabase
        .from('technicians')
        .select('*')
        .eq('org_id', currentOrgId)

      const { data: customersData } = await supabase
        .from('customers')
        .select('*')
        .eq('org_id', currentOrgId)

      const contracts = (contractsData as Contract[]) || []
      const technicians = (techniciansData as Technician[]) || []
      const customers = (customersData as Customer[]) || []

      const contractById = new Map(contracts.map((c) => [c.id, c]))
      const technicianById = new Map(technicians.map((t) => [t.id, t]))
      const customerById = new Map(customers.map((c) => [c.id, c]))

      // Resolve the customer for a service_history row:
      //   1) explicit customer_id on the row (manual / non-contract job), else
      //   2) the customer of the linked contract.
      const resolveCustomer = (row: any): Customer | undefined => {
        if (row?.customer_id && customerById.has(row.customer_id)) {
          return customerById.get(row.customer_id)
        }
        const contract = row?.contract_id ? contractById.get(row.contract_id) : undefined
        if (contract?.customer_id) return customerById.get(contract.customer_id)
        return undefined
      }

      const resolveContractName = (row: any): string => {
        const contract = row?.contract_id ? contractById.get(row.contract_id) : undefined
        if (contract?.contract_name) return contract.contract_name
        // Contract-less manual job — fall back to a short snippet of the notes,
        // otherwise a generic label so the column never reads "Unknown".
        if (row?.notes) {
          const firstLine = String(row.notes).split('\n')[0].trim()
          if (firstLine) return firstLine.length > 50 ? firstLine.slice(0, 50) + '…' : firstLine
        }
        return 'Field Service'
      }

      const baseRecords: ServiceRecord[] = ((historyData as ServiceHistory[]) || []).map((record) => {
        const contract = record.contract_id ? contractById.get(record.contract_id) : undefined
        const technician = record.technician_id ? technicianById.get(record.technician_id) : undefined
        const customer = resolveCustomer(record as any)

        return {
          ...record,
          customerName: customer?.name || 'Unknown',
          contractName: resolveContractName(record as any),
          technicianName: technician?.name || 'Unknown',
          contractPrice: contract?.contracts_price ?? null,
          source: 'service_history' as const,
        }
      })

      // ── Safety net ─────────────────────────────────────────────────────
      // Include completed technician_jobs that don't already have a matching
      // service_history row — covers completions logged before the write
      // path started always inserting into service_history.
      const { data: completedJobsData } = await supabase
        .from('technician_jobs')
        .select('*')
        .eq('org_id', currentOrgId)
        .eq('status', 'completed')

      const completedJobs = (completedJobsData as any[]) || []

      const representedKeys = new Set<string>()
      for (const r of baseRecords) {
        const dateKey = r.service_date || ''
        const dedupeKey = r.contract_id
          ? `c|${r.contract_id}|${dateKey}`
          : `m|${(r as any).customer_id ?? ''}|${dateKey}`
        representedKeys.add(dedupeKey)
      }

      const jobDerived: ServiceRecord[] = []
      for (const job of completedJobs) {
        const serviceDate = job.completed_at ? String(job.completed_at).split('T')[0] : null
        if (!serviceDate) continue

        const dedupeKey = job.contract_id
          ? `c|${job.contract_id}|${serviceDate}`
          : `m|${job.customer_id ?? ''}|${serviceDate}`
        if (representedKeys.has(dedupeKey)) continue

        const customer = job.customer_id ? customerById.get(job.customer_id) : undefined
        const contract = job.contract_id ? contractById.get(job.contract_id) : undefined
        const technician = job.technician_id ? technicianById.get(job.technician_id) : undefined

        jobDerived.push({
          // Cast broadly; the shape mirrors service_history + display fields.
          ...(job as unknown as ServiceHistory),
          id: `job-${job.id}`,
          contract_id: job.contract_id ?? null,
          technician_id: job.technician_id ?? null,
          service_date: serviceDate,
          status: 'completed',
          notes: job.notes ?? null,
          photo_url: job.photo_url ?? null,
          org_id: job.org_id,
          customerName: customer?.name || 'Unknown',
          contractName: contract?.contract_name || job.title || 'Field Service',
          technicianName: technician?.name || 'Unknown',
          contractPrice: contract?.contracts_price ?? null,
          source: 'technician_job',
        } as unknown as ServiceRecord)

        representedKeys.add(dedupeKey)
      }

      // ── Customer complaints: only resolved ones are service history ─────
      const { data: complaintsData, error: complaintsError } = await supabase
        .from('complaints')
        .select('*')
        .eq('org_id', currentOrgId)
        .eq('status', 'resolved')

      if (complaintsError) console.error('Error loading complaints:', complaintsError)

      const complaintRecords: ServiceRecord[] = ((complaintsData as Complaint[]) || []).map((c) => {
        const technician = c.technician_id ? technicianById.get(c.technician_id) : undefined
        const customer = c.customer_id ? customerById.get(c.customer_id) : undefined
        return {
          id: `cmp-${c.id}`,
          org_id: c.org_id,
          contract_id: null,
          technician_id: c.technician_id,
          customer_id: c.customer_id,
          service_date: complaintHistoryDate(c),
          status: complaintDisplayStatus(c),
          notes: complaintHistoryNotes(c),
          photo_url: null,
          created_at: c.created_at,
          customerName: customer?.name || c.customer_name,
          contractName: complaintHistoryTitle(c),
          technicianName: technician?.name || 'Not assigned',
          contractPrice: null,
          source: 'complaint',
        } as unknown as ServiceRecord
      })

      const records: ServiceRecord[] = [...baseRecords, ...jobDerived, ...complaintRecords].sort((a, b) =>
        (b.service_date || '').localeCompare(a.service_date || '')
      )

      setServiceRecords(records)
      setFilteredRecords(records)
    } catch (error) {
      console.error('Error loading service history:', error)
      toast.error('Failed to load service history')
    } finally {
      setLoading(false)
    }
  }

  const handleFilter = () => {
    let filtered = serviceRecords

    if (searchTerm) {
      const q = searchTerm.toLowerCase()
      filtered = filtered.filter(r =>
        r.customerName.toLowerCase().includes(q) ||
        r.contractName.toLowerCase().includes(q) ||
        r.technicianName.toLowerCase().includes(q)
      )
    }

    if (filterMonth !== 'all') {
      const monthNum = parseInt(filterMonth)
      filtered = filtered.filter(r => {
        if (!r.service_date) return false
        const date = new Date(r.service_date)
        return date.getMonth() === monthNum
      })
    }

    if (filterFromDate) {
      const from = new Date(filterFromDate)
      from.setHours(0, 0, 0, 0)
      filtered = filtered.filter(r => {
        if (!r.service_date) return false
        return new Date(r.service_date) >= from
      })
    }

    if (filterToDate) {
      const to = new Date(filterToDate)
      to.setHours(23, 59, 59, 999)
      filtered = filtered.filter(r => {
        if (!r.service_date) return false
        return new Date(r.service_date) <= to
      })
    }

    setFilteredRecords(filtered)
  }

  useEffect(() => {
    handleFilter()
  }, [searchTerm, filterMonth, filterFromDate, filterToDate, serviceRecords])

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '—'
    const d = new Date(dateStr)
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  const hasActiveFilters =
    !!searchTerm || filterMonth !== 'all' || !!filterFromDate || !!filterToDate

  const resetFilters = () => {
    setSearchTerm("")
    setFilterMonth("all")
    setFilterFromDate("")
    setFilterToDate("")
  }

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">
        {/* Page Header */}
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Service History</h1>
            <p className="text-muted-foreground">View completed services and maintenance records</p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setExportModalOpen(true)}
            >
              <Download className="mr-2 size-4" />
              Export Report
            </Button>
          </div>
        </div>

        {/* ── Standalone Filter Bar (no card) ── */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:flex-wrap">
          {/* Search */}
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search by customer, technician, or contract..."
              className="pl-10"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          {/* Date range + month */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:flex-none">
                <Calendar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="date"
                  aria-label="From date"
                  className="w-full sm:w-[155px] pl-9"
                  value={filterFromDate}
                  max={filterToDate || undefined}
                  onChange={(e) => setFilterFromDate(e.target.value)}
                />
              </div>
              <span className="text-sm text-muted-foreground shrink-0">to</span>
              <div className="relative flex-1 sm:flex-none">
                <Calendar className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="date"
                  aria-label="To date"
                  className="w-full sm:w-[155px] pl-9"
                  value={filterToDate}
                  min={filterFromDate || undefined}
                  onChange={(e) => setFilterToDate(e.target.value)}
                />
              </div>
            </div>

            <Select value={filterMonth} onValueChange={setFilterMonth}>
              <SelectTrigger className="w-full sm:w-[160px]">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                {MONTHS.map((month) => (
                  <SelectItem key={month.value} value={month.value}>
                    {month.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={resetFilters}
              className="shrink-0 self-start lg:self-auto"
            >
              <X className="mr-1 size-4" />
              Clear
            </Button>
          )}
        </div>

        {/* Desktop: Service History Table */}
        <Card className="hidden md:block">
          <CardHeader>
            <CardTitle>Service Records</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-center py-8 text-muted-foreground">Loading service history...</div>
            ) : filteredRecords.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">No service records found</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead>Contract</TableHead>
                    <TableHead>Technician</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="max-w-[200px]">Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRecords.map((record) => (
                    <TableRow key={record.id}>
                      <TableCell className="font-medium">{record.customerName}</TableCell>
                      <TableCell>{record.contractName}</TableCell>
                      <TableCell>{record.technicianName}</TableCell>
                      <TableCell>{formatDate(record.service_date)}</TableCell>
                      <TableCell>
                        {record.contractPrice != null
                          ? `₹${record.contractPrice.toLocaleString('en-IN')}`
                          : '—'}
                      </TableCell>
                      <TableCell>{getStatusBadge(record.status)}</TableCell>
                      <TableCell className="max-w-[200px]">
                        <span className="text-sm text-muted-foreground line-clamp-2">
                          {record.notes}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* Mobile: Service History Cards */}
        <div className="flex flex-col gap-4 md:hidden">
          {loading ? (
            <div className="text-center py-8 text-muted-foreground">Loading service history...</div>
          ) : filteredRecords.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">No service records found</div>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                Showing{" "}
                <span className="font-medium text-foreground">{filteredRecords.length}</span>{" "}
                records{" "}
                {hasActiveFilters ? 'matching filters' : 'in total'}
              </p>

              {filteredRecords.map((record) => (
                <Card key={record.id} className="relative">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                          <FileText className="size-5 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <CardTitle className="text-sm font-semibold leading-tight truncate">
                            {record.contractName}
                          </CardTitle>
                          <CardDescription className="text-xs truncate mt-0.5">
                            {record.customerName}
                          </CardDescription>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {getStatusBadge(record.status)}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Customer</p>
                        <p className="text-sm font-medium">{record.customerName}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Technician</p>
                        <p className="text-sm font-medium">{record.technicianName}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Date</p>
                        <p className="text-sm font-medium">{formatDate(record.service_date)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Price</p>
                        <p className="text-sm font-medium">
                          {record.contractPrice != null
                            ? `₹${record.contractPrice.toLocaleString('en-IN')}`
                            : '—'}
                        </p>
                      </div>
                      {record.notes && (
                        <div className="col-span-2">
                          <p className="text-xs text-muted-foreground mb-0.5">Notes</p>
                          <p className="text-sm font-medium line-clamp-2">{record.notes}</p>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-end pt-2 border-t border-border">
                      <span className="text-xs text-muted-foreground">Service Record</span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </>
          )}
        </div>

        <ExportModal
          open={exportModalOpen}
          onOpenChange={setExportModalOpen}
          records={filteredRecords}
          orgId={currentOrgId}
        />
      </div>
    </DashboardLayout>
  )
}
