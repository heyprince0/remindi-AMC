"use client"

import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { supabase } from "@/lib/supabase"
import { toast } from "sonner"
import { AlertCircle } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"

interface InventoryItem {
  id: string
  org_id: string
  name: string
  current_stock: number
  unit: string
}

interface StockInOutDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: InventoryItem | null
  mode: "in" | "out"
  orgId: string
  onSuccess: () => void
}

const OUT_REASONS = ["Sold", "Used", "Returned", "Adjustment", "Damage", "Sample", "Other"]
const IN_REASONS = ["Purchase", "Returned", "Adjustment", "Other"]
const TECHNICIAN_NOTE_PREFIX = "[[technician-name:"

const REASON_DISPLAY_MAP: Record<string, string> = {
  Sold: "Sell",
  Purchase: "Purchase",
  Used: "Used",
  Returned: "Returned",
  Adjustment: "Adjustment",
  Damage: "Damage",
  Sample: "Sample",
  Other: "Other",
}

export default function StockInOutDialog({
  open,
  onOpenChange,
  item,
  mode,
  orgId,
  onSuccess,
}: StockInOutDialogProps) {
  const [quantity, setQuantity] = useState("")
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [supplierId, setSupplierId] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [saleRecipientType, setSaleRecipientType] = useState<"customer" | "technician">("customer")
  const [technicianId, setTechnicianId] = useState("")
  const [technicianName, setTechnicianName] = useState("")
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([])
  const [technicians, setTechnicians] = useState<Array<{ id: string; name: string }>>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setQuantity("")
      setReason("")
      setNotes("")
      setSupplierId("")
      setCustomerName("")
      setSaleRecipientType("customer")
      setTechnicianId("")
      setTechnicianName("")
      setError("")
      loadSuppliers()
      loadTechnicians()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orgId])

  const loadSuppliers = async () => {
    try {
      const { data, error } = await supabase
        .from("inventory_suppliers")
        .select("id, name")
        .eq("org_id", orgId)

      if (error) throw error
      setSuppliers(data || [])
    } catch (error) {
      console.error("Error loading suppliers:", error)
    }
  }

  const loadTechnicians = async () => {
    try {
      const { data, error } = await supabase
        .from("technicians")
        .select("id, name")
        .eq("org_id", orgId)

      if (error) throw error
      setTechnicians(data || [])
    } catch (error) {
      console.error("Error loading technicians:", error)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")

    if (!item) return

    const parsedQuantity = Number.parseFloat(quantity)
    if (!quantity.trim() || !Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
      setError("Quantity must be greater than 0")
      return
    }
    if (!reason) {
      setError("Please select a reason")
      return
    }
    if (mode === "out" && reason === "Sold") {
      const recipientName = saleRecipientType === "technician" ? technicianName.trim() : customerName.trim()
      if (!recipientName) {
        setError(saleRecipientType === "technician" ? "Please enter a technician name" : "Please enter a customer name")
        return
      }
    }

    setLoading(true)
    try {
      const newStock = mode === "in"
        ? item.current_stock + parsedQuantity
        : item.current_stock - parsedQuantity

      if (mode === "out" && newStock < 0) {
        setError(`Cannot reduce stock below 0. Current stock: ${item.current_stock} ${item.unit}`)
        return
      }

      const { error: updateError } = await supabase
        .from("inventory_items")
        .update({ current_stock: newStock })
        .eq("id", item.id)
        .eq("org_id", orgId)

      if (updateError) throw updateError

      const movementData: any = {
        org_id: orgId,
        item_id: item.id,
        movement_type: mode,
        quantity: parsedQuantity,
        reason: reason,
        supplier_id: supplierId || null,
        technician_id: (reason === "Used" || (reason === "Sold" && saleRecipientType === "technician")) ? technicianId || null : null,
        notes: notes || null,
      }

      const sellsToTechnician = mode === "out" && reason === "Sold" && saleRecipientType === "technician"
      if (mode === "out" && reason === "Sold" && saleRecipientType === "customer") {
        movementData.customer_name = customerName.trim()
      }

      if (mode === "out" && (reason === "Used" || sellsToTechnician) && technicianName.trim()) {
        const technicianMarker = `${TECHNICIAN_NOTE_PREFIX}${encodeURIComponent(technicianName.trim())}]]`
        movementData.notes = [notes.trim(), technicianMarker].filter(Boolean).join("\n\n")
      }

      const { error: movementError } = await supabase
        .from("inventory_stock_movements")
        .insert([movementData])

      if (movementError) throw movementError

      toast.success(`Stock ${mode === "in" ? "added" : "removed"} successfully`)
      onOpenChange(false)
      onSuccess()
    } catch (error) {
      console.error("Error updating stock:", error)
      toast.error("Failed to update stock")
    } finally {
      setLoading(false)
    }
  }

  const allReasons = mode === "out" ? OUT_REASONS : IN_REASONS
  const primaryReasons = mode === "out" ? ["Sold", "Used"] : ["Purchase"]
  const otherReasons = allReasons.filter(r => !primaryReasons.includes(r))

  const getDisplayName = (r: string) => REASON_DISPLAY_MAP[r] || r

  // Determine visibility for customer and technician fields (only for stock out)
  const showCustomer = mode === "out" && reason === "Sold"
  const showTechnician = mode === "out" && reason === "Used"
  // For other reasons, hide both (only "Sell" and "Used" have dedicated fields)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === "in" ? "Stock In" : "Stock Out"}: {item?.name}
          </DialogTitle>
          <DialogDescription>
            Current Stock: {item?.current_stock} {item?.unit}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* Quantity */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="quantity">Quantity {item?.unit && `(${item.unit})`} *</Label>
            <Input
              id="quantity"
              type="number"
              inputMode="decimal"
              placeholder="0"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              min="0"
              step="0.01"
              required
            />
          </div>

          {/* Reason */}
          <div className="flex flex-col gap-2">
            <Label>Reason *</Label>
            <div className="flex flex-wrap items-center gap-2">
              {primaryReasons.map((r) => (
                <Button
                  key={r}
                  type="button"
                  variant={reason === r ? "default" : "outline"}
                  size="sm"
                  onClick={() => setReason(r)}
                  className="flex-1 sm:flex-none"
                >
                  {getDisplayName(r)}
                </Button>
              ))}
              <Select
                value={otherReasons.includes(reason) ? reason : ""}
                onValueChange={(val) => setReason(val)}
              >
                <SelectTrigger className="h-8 flex-1 text-sm sm:flex-none sm:w-[160px]">
                  <SelectValue placeholder="More reasons" />
                </SelectTrigger>
                <SelectContent>
                  {otherReasons.map((r) => (
                    <SelectItem key={r} value={r}>
                      {getDisplayName(r)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Supplier (only for Stock In) */}
          {mode === "in" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="supplier">Supplier (optional)</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select supplier" />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Sell recipient */}
          {showCustomer && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="saleRecipientType">Sell to</Label>
                <Select
                  value={saleRecipientType}
                  onValueChange={(value) => {
                    setSaleRecipientType(value === "technician" ? "technician" : "customer")
                    setCustomerName("")
                    setTechnicianId("")
                    setTechnicianName("")
                  }}
                >
                  <SelectTrigger id="saleRecipientType">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="customer">Customer</SelectItem>
                    <SelectItem value="technician">Technician</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {saleRecipientType === "customer" ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="customerName">Customer Name</Label>
                  <Input
                    id="customerName"
                    placeholder="Enter customer name"
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="saleTechnicianName">Technician Name</Label>
                  <Input
                    id="saleTechnicianName"
                    list="stock-technician-options"
                    placeholder="Select or type a technician name"
                    value={technicianName}
                    onChange={(event) => {
                      const name = event.target.value
                      setTechnicianName(name)
                      const selected = technicians.find((technician) => technician.name.toLowerCase() === name.trim().toLowerCase())
                      setTechnicianId(selected?.id ?? "")
                    }}
                  />
                  <datalist id="stock-technician-options">
                    {technicians.map((technician) => (
                      <option key={technician.id} value={technician.name} />
                    ))}
                  </datalist>
                </div>
              )}
            </div>
          )}

          {/* Technician – only for Stock Out with "Used" reason */}
          {showTechnician && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="technician">Technician</Label>
              <Input
                id="technician"
                list="stock-technician-options"
                placeholder="Select or type a technician name"
                value={technicianName}
                onChange={(event) => {
                  const name = event.target.value
                  setTechnicianName(name)
                  const selected = technicians.find((technician) => technician.name.toLowerCase() === name.trim().toLowerCase())
                  setTechnicianId(selected?.id ?? "")
                }}
              />
              <datalist id="stock-technician-options">
                {technicians.map((technician) => (
                  <option key={technician.id} value={technician.name} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">Choose an existing technician or enter a name.</p>
            </div>
          )}

          {/* Notes */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea
              id="notes"
              placeholder="Add any notes about this movement..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Processing..." : mode === "in" ? "Add Stock" : "Remove Stock"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
