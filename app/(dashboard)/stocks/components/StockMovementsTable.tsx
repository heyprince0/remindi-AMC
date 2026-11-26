"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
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
import { supabase } from "@/lib/supabase"
import { Search, ArrowUp, ArrowDown, X } from "lucide-react"
import { toast } from "sonner"

interface StockMovement {
  id: string
  org_id: string
  item_id: string
  movement_type: "in" | "out"
  quantity: number
  reason: string
  reference_type: string | null
  reference_id: string | null
  supplier_id: string | null
  technician_id: string | null
  customer_name: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

interface InventoryItem {
  id: string
  name: string
  purchase_price: number
  selling_price: number
  technician_price: number | null
}

interface TechnicianOption {
  id: string
  name: string
}

interface SupplierOption {
  id: string
  name: string
}

interface StockMovementsTableProps {
  orgId: string
}

export default function StockMovementsTable({ orgId }: StockMovementsTableProps) {
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [items, setItems] = useState<InventoryItem[]>([])
  const [technicians, setTechnicians] = useState<TechnicianOption[]>([])
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState("")
  const [filterType, setFilterType] = useState("all")
  const [filterReason, setFilterReason] = useState("all")
  const [filterDate, setFilterDate] = useState("")

  useEffect(() => {
    loadData()
  }, [orgId])

  const loadData = async () => {
    try {
      setLoading(true)

      const [movementsRes, itemsRes, techniciansRes, suppliersRes] = await Promise.all([
        supabase
          .from("inventory_stock_movements")
          .select("*")
          .eq("org_id", orgId)
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("inventory_items")
          .select("id, name, purchase_price, selling_price, technician_price")
          .eq("org_id", orgId),
        supabase.from("technicians").select("id, name").eq("org_id", orgId),
        supabase.from("inventory_suppliers").select("id, name").eq("org_id", orgId),
      ])

      if (movementsRes.error) throw movementsRes.error
      if (itemsRes.error) throw itemsRes.error
      if (techniciansRes.error) throw techniciansRes.error
      if (suppliersRes.error) throw suppliersRes.error

      setMovements(movementsRes.data || [])
      setItems(itemsRes.data || [])
      setTechnicians(techniciansRes.data || [])
      setSuppliers(suppliersRes.data || [])
    } catch (error) {
      console.error("Error loading stock movements:", error)
      toast.error("Failed to load stock movements")
    } finally {
      setLoading(false)
    }
  }

  const getItem = (itemId: string) => items.find((i) => i.id === itemId)
  const getItemName = (itemId: string) => getItem(itemId)?.name || "Unknown Item"
  const getTypedTechnicianName = (notes: string | null) => {
    const marker = notes?.match(/\[\[technician-name:([^\]]*)\]\]/)
    if (!marker) return ""
    try {
      return decodeURIComponent(marker[1])
    } catch {
      return ""
    }
  }
  const getTechnicianName = (id: string | null, notes: string | null = null) => {
    if (id) return technicians.find((technician) => technician.id === id)?.name || getTypedTechnicianName(notes) || "—"
    return getTypedTechnicianName(notes) || "—"
  }
  const getMovementNotes = (notes: string | null) =>
    notes?.replace(/\n?\n?\[\[technician-name:[^\]]*\]\]/g, "").trim() || ""
  const getSupplierName = (id: string | null) => {
    if (!id) return "—"
    return suppliers.find((s) => s.id === id)?.name || "—"
  }

  const getDisplayReason = (reason: string) => {
    if (reason === "Sold") return "Sell"
    return reason
  }

  const getMovementTotal = (movement: StockMovement): { amount: number; sign: string; color: string } | null => {
    const item = getItem(movement.item_id)
    if (!item) return null

    const qty = movement.quantity
    const purchaseCost = qty * (item.purchase_price || 0)
    const sellingRevenue = qty * (item.selling_price || 0)
    const technicianRevenue = qty * (item.technician_price ?? item.selling_price ?? 0)

    if (movement.movement_type === "in") {
      switch (movement.reason) {
        // ── Money goes OUT — we paid to restock ──
        case "Purchase":
          return { amount: purchaseCost, sign: "-", color: "text-red-600" }

        // ── Customer/job returned item — we get selling value back ──
        case "Return":
        case "Customer Return":
        case "Sales Return":
          return { amount: sellingRevenue, sign: "+", color: "text-green-600" }

        // ── Supplier gave a replacement/credit — recover at purchase price ──
        case "Supplier Return Received":
        case "Warranty Return":
          return { amount: purchaseCost, sign: "+", color: "text-green-600" }

        // ── Internal additions — valued at purchase price, no cash flow ──
        case "Initial Stock":
        case "Opening Stock":
        case "Transfer In":
        case "Adjustment":
        case "Found":
        default:
          return { amount: purchaseCost, sign: "+", color: "text-green-600" }
      }
    } else {
      switch (movement.reason) {
        // ── Money comes IN — we earned selling price ──
        case "Sold":
        case "Sale": {
          const soldToTechnician = Boolean(movement.technician_id || getTypedTechnicianName(movement.notes))
          return soldToTechnician
            ? { amount: technicianRevenue, sign: "+", color: "text-green-600" }
            : { amount: sellingRevenue, sign: "+", color: "text-green-600" }
        }

        // ── Used stock is an expense valued at technician price ──
        case "Used":
          return { amount: technicianRevenue, sign: "-", color: "text-red-600" }
        case "Usage":
        case "Job Usage":
        case "AMC Usage":
        case "Service":
          return { amount: purchaseCost, sign: "-", color: "text-red-600" }

        // ── Loss events — valued at purchase price ──
        case "Damaged":
        case "Damage":
        case "Waste":
        case "Expired":
        case "Lost":
        case "Theft":
        case "Defective":
          return { amount: purchaseCost, sign: "-", color: "text-red-600" }

        // ── Returned to supplier — we get purchase price back ──
        case "Return to Supplier":
        case "Supplier Return":
          return { amount: purchaseCost, sign: "+", color: "text-green-600" }

        // ── Internal removals — valued at purchase price, no cash in ──
        case "Transfer Out":
        case "Adjustment":
        case "Sample":
        default:
          return { amount: purchaseCost, sign: "-", color: "text-red-600" }
      }
    }
  }

  const filteredMovements = movements.filter((movement) => {
    const itemName = getItemName(movement.item_id).toLowerCase()
    const matchesSearch = itemName.includes(searchTerm.toLowerCase())
    const matchesType = filterType === "all" || movement.movement_type === filterType
    const matchesReason = filterReason === "all" || movement.reason === filterReason
    const matchesDate = !filterDate || movement.created_at.split("T")[0] === filterDate
    return matchesSearch && matchesType && matchesReason && matchesDate
  })

  const uniqueReasons = Array.from(new Set(movements.map((m) => m.reason).filter(Boolean))).sort()

  const hasActiveFilters =
    searchTerm !== "" || filterType !== "all" || filterReason !== "all" || filterDate !== ""

  const clearFilters = () => {
    setSearchTerm("")
    setFilterType("all")
    setFilterReason("all")
    setFilterDate("")
  }

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    return date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  const formatINR = (amount: number) => `₹${(amount || 0).toLocaleString("en-IN")}`

  const FiltersRow = (
    <div className="flex flex-col gap-3">
      {/* Search – full-width with clear X */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          placeholder="Search items..."
          className="h-11 pl-10 pr-10"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm("")}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Clear search"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {/* Filters + global clear */}
      <div className="flex items-center gap-2">
        <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 md:flex md:flex-none md:gap-2">
          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-full md:w-[120px]">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="in">Stock In</SelectItem>
              <SelectItem value="out">Stock Out</SelectItem>
            </SelectContent>
          </Select>

          <Select value={filterReason} onValueChange={setFilterReason}>
            <SelectTrigger className="w-full md:w-[140px]">
              <SelectValue placeholder="Reason" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Reasons</SelectItem>
              {uniqueReasons.map((reason) => (
                <SelectItem key={reason} value={reason}>{reason}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Input
            type="date"
            className="w-full md:w-[160px]"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            aria-label="Filter by date"
          />
        </div>

        {hasActiveFilters && (
          <Button
            variant="outline"
            size="sm"
            onClick={clearFilters}
            className="shrink-0 px-2 text-muted-foreground hover:text-foreground md:px-3"
            aria-label="Clear filters"
          >
            <X className="size-4 md:mr-1" />
            <span className="hidden md:inline">Clear</span>
          </Button>
        )}
      </div>

      {/* Result count */}
      {!loading && (
        <p className="text-xs text-muted-foreground">
          Showing <span className="font-medium text-foreground">{filteredMovements.length}</span> of{" "}
          <span className="font-medium text-foreground">{movements.length}</span> movements
          {hasActiveFilters && <span className="ml-1">· filtered</span>}
        </p>
      )}
    </div>
  )

  const emptyMessage = hasActiveFilters
    ? "No movements found matching filters"
    : "No stock movements recorded"

  return (
    <div className="flex flex-col gap-4 overflow-x-hidden">

      {/* ── DESKTOP Table (Card untouched) ── */}
      <Card className="hidden md:block">
        <CardHeader>
          <CardTitle>Stock Movements</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {FiltersRow}
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date &amp; Time</TableHead>
                  <TableHead>Item</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Technician</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                      Loading stock movements...
                    </TableCell>
                  </TableRow>
                ) : filteredMovements.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                      {emptyMessage}
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredMovements.map((movement) => {
                    const total = getMovementTotal(movement)
                    return (
                      <TableRow key={movement.id}>
                        <TableCell className="text-sm whitespace-nowrap">{formatDate(movement.created_at)}</TableCell>
                        <TableCell className="font-medium">{getItemName(movement.item_id)}</TableCell>
                        <TableCell>
                          <Badge className={movement.movement_type === "in" ? "bg-green-500/10 text-green-600 border-green-500/20" : "bg-red-500/10 text-red-600 border-red-500/20"}>
                            {movement.movement_type === "in" ? "In" : "Out"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {movement.movement_type === "in" ? "+" : "-"}{movement.quantity}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {total ? (
                            <span className={total.color}>
                              {total.sign}{formatINR(total.amount)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-sm">{getDisplayReason(movement.reason)}</TableCell>
                        <TableCell className="text-sm">{getTechnicianName(movement.technician_id, movement.notes)}</TableCell>
                        <TableCell className="text-sm">{getSupplierName(movement.supplier_id)}</TableCell>
                        <TableCell className="text-sm">{movement.customer_name || "—"}</TableCell>
                        <TableCell className="text-sm text-muted-foreground max-w-xs truncate">{getMovementNotes(movement.notes) || "—"}</TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ── MOBILE Cards (untouched) ── */}
      <div className="flex flex-col gap-4 md:hidden">
        <h2 className="text-lg font-semibold">Stock Movements</h2>
        {FiltersRow}
        {loading ? (
          <div className="text-center py-8 text-muted-foreground">Loading stock movements...</div>
        ) : filteredMovements.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">{emptyMessage}</div>
        ) : (
          filteredMovements.map((movement) => {
            const total = getMovementTotal(movement)
            const technicianName = getTechnicianName(movement.technician_id, movement.notes)
            const supplierName = getSupplierName(movement.supplier_id)
            const customerName = movement.customer_name

            return (
              <Card key={movement.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`flex size-11 shrink-0 items-center justify-center rounded-lg ${movement.movement_type === "in" ? "bg-green-500/10" : "bg-red-500/10"}`}>
                        {movement.movement_type === "in"
                          ? <ArrowUp className="size-5 text-green-600" />
                          : <ArrowDown className="size-5 text-red-600" />
                        }
                      </div>
                      <div className="min-w-0">
                        {/* ── FIX: allow long names to wrap ── */}
                        <CardTitle className="text-sm font-semibold leading-tight break-words">
                          {getItemName(movement.item_id)}
                        </CardTitle>
                        <CardDescription className="text-xs break-words mt-0.5">
                          {formatDate(movement.created_at)}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <div className="flex items-center gap-2">
                        <Badge className={movement.movement_type === "in" ? "bg-green-500/10 text-green-600 border-green-500/20" : "bg-red-500/10 text-red-600 border-red-500/20"}>
                          {movement.movement_type === "in" ? "In" : "Out"}
                        </Badge>
                        <span className={`text-sm font-bold ${movement.movement_type === "in" ? "text-green-600" : "text-red-600"}`}>
                          {movement.movement_type === "in" ? "+" : "-"}{movement.quantity}
                        </span>
                      </div>
                      {total && (
                        <span className={`text-sm font-semibold ${total.color}`}>
                          {total.sign}{formatINR(total.amount)}
                        </span>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Reason</p>
                      <p className="text-sm font-medium">{getDisplayReason(movement.reason)}</p>
                    </div>
                    {technicianName && technicianName !== "—" && (
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Technician</p>
                        <p className="text-sm font-medium">{technicianName}</p>
                      </div>
                    )}
                    {supplierName && supplierName !== "—" && (
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Supplier</p>
                        <p className="text-sm font-medium">{supplierName}</p>
                      </div>
                    )}
                    {customerName && customerName.trim() !== "" && customerName !== "—" && (
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">Customer</p>
                        <p className="text-sm font-medium">{customerName}</p>
                      </div>
                    )}
                    {getMovementNotes(movement.notes) && (
                      <div className="col-span-2">
                        <p className="text-xs text-muted-foreground mb-0.5">Notes</p>
                        <p className="text-sm font-medium">{getMovementNotes(movement.notes)}</p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })
        )}
      </div>
    </div>
  )
}
