'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { supabase, type Customer } from '@/lib/supabase'
import { useServiceType } from '@/lib/service-type-context'
import { SERVICE_CAPABILITIES } from '@/lib/service-config'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

interface AddCustomerModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  editingCustomer?: Customer | null
  userId: string
  orgId: string
}

export function AddCustomerModal({
  open,
  onOpenChange,
  onSuccess,
  editingCustomer,
  userId,
  orgId,
}: AddCustomerModalProps) {
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  // ── Service type + capabilities from context ──────────────────────────
  const { primaryServiceType } = useServiceType()
  const caps =
    (primaryServiceType && SERVICE_CAPABILITIES[primaryServiceType]) ||
    SERVICE_CAPABILITIES.Other
  const showBrand = caps.customer.showBrand
  const showMachineName = caps.customer.showMachineName

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    alternate_phone: '',
    address: '',
    brand: '',
    machine_name: '',
    notes: '',
  })

  useEffect(() => {
    if (editingCustomer) {
      setFormData({
        name: editingCustomer.name || '',
        phone: editingCustomer.phone || '',
        alternate_phone: editingCustomer.alternate_phone || '',
        address: editingCustomer.address || '',
        brand: showBrand ? editingCustomer.brand || '' : '',
        machine_name: showMachineName ? editingCustomer.machine_name || '' : '',
        notes: editingCustomer.notes || '',
      })
    } else {
      setFormData({
        name: '',
        phone: '',
        alternate_phone: '',
        address: '',
        brand: '',
        machine_name: '',
        notes: '',
      })
    }
    setErrors({})
  }, [editingCustomer, open, showBrand, showMachineName])

  const validateForm = () => {
    const newErrors: Record<string, string> = {}
    if (!formData.name.trim()) newErrors.name = 'Name is required'
    if (!formData.phone.trim()) newErrors.phone = 'Phone is required'
    if (!formData.address.trim()) newErrors.address = 'Address is required'
    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validateForm()) return

    setLoading(true)
    try {
      const customerData = {
        name: formData.name.trim(),
        phone: formData.phone.trim(),
        alternate_phone: formData.alternate_phone.trim() || null,
        address: formData.address.trim(),
        brand: showBrand ? formData.brand.trim() || null : null,
        machine_name: showMachineName ? formData.machine_name.trim() || null : null,
        notes: formData.notes.trim() || null,
        org_id: orgId,
      }

      if (editingCustomer) {
        const { error } = await supabase
          .from('customers')
          .update(customerData)
          .eq('id', editingCustomer.id)
          .eq('org_id', orgId)
        if (error) throw error
        toast.success('Customer updated successfully')
      } else {
        const { error } = await supabase
          .from('customers')
          .insert({ user_id: userId, ...customerData })
        if (error) throw error
        toast.success('Customer added!')
      }

      onOpenChange(false)
      onSuccess()
    } catch (error) {
      console.error('Error saving customer:', error)
      toast.error('Failed to save customer')
    } finally {
      setLoading(false)
    }
  }

  const field = (key: keyof typeof formData, value: string) =>
    setFormData(prev => ({ ...prev, [key]: value }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(92dvh,760px)] w-[calc(100%-1rem)] max-w-md flex-col gap-0 overflow-hidden p-0 sm:w-full">
        <DialogHeader className="shrink-0 border-b px-5 pb-4 pt-5 text-left sm:px-6">
          <DialogTitle>{editingCustomer ? 'Edit Customer' : 'Add New Customer'}</DialogTitle>
          <DialogDescription>Add contact details so you can find this customer later.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-5 sm:px-6">
          {/* Name */}
          <div className="space-y-2">
            <Label htmlFor="name">Name <span className="text-red-500">*</span></Label>
            <Input
              id="name"
              placeholder="Customer name"
              value={formData.name}
              onChange={e => field('name', e.target.value)}
              className={errors.name ? 'border-red-500' : ''}
            />
            {errors.name && <p className="text-xs text-red-500">{errors.name}</p>}
          </div>

          {/* Phone */}
          <div className="space-y-2">
            <Label htmlFor="phone">Phone <span className="text-red-500">*</span></Label>
            <Input
              id="phone"
              type="tel"
              placeholder="Phone number"
              value={formData.phone}
              onChange={e => field('phone', e.target.value)}
              className={errors.phone ? 'border-red-500' : ''}
            />
            {errors.phone && <p className="text-xs text-red-500">{errors.phone}</p>}
          </div>

          {/* Alternate Phone (optional) */}
          <div className="space-y-2">
            <Label htmlFor="alternate_phone">
              Alternate Phone{' '}
              <span className="text-muted-foreground text-xs">(optional)</span>
            </Label>
            <Input
              id="alternate_phone"
              type="tel"
              placeholder="Alternate phone number"
              value={formData.alternate_phone}
              onChange={e => field('alternate_phone', e.target.value)}
            />
          </div>

          {/* Address */}
          <div className="space-y-2">
            <Label htmlFor="address">Address <span className="text-red-500">*</span></Label>
            <Textarea
              id="address"
              placeholder="Street / building address"
              value={formData.address}
              onChange={e => field('address', e.target.value)}
              className={errors.address ? 'border-red-500' : ''}
              rows={2}
            />
            {errors.address && <p className="text-xs text-red-500">{errors.address}</p>}
          </div>

          {/* Brand & Machine Name — only rendered when the current service type collects them */}
          {(showBrand || showMachineName) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {showBrand && (
                <div className="space-y-2">
                  <Label htmlFor="brand">
                    Brand <span className="text-muted-foreground text-xs">(optional)</span>
                  </Label>
                  <Input
                    id="brand"
                    placeholder={caps.customer.brandPlaceholder ?? 'Brand'}
                    value={formData.brand}
                    onChange={e => field('brand', e.target.value)}
                  />
                </div>
              )}
              {showMachineName && (
                <div className="space-y-2">
                  <Label htmlFor="machine_name">
                    Machine Name <span className="text-muted-foreground text-xs">(optional)</span>
                  </Label>
                  <Input
                    id="machine_name"
                    placeholder={caps.customer.machinePlaceholder ?? 'Machine'}
                    value={formData.machine_name}
                    onChange={e => field('machine_name', e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {/* Notes */}
          <div className="space-y-2">
            <Label htmlFor="notes">
              Notes <span className="text-muted-foreground text-xs">(optional)</span>
            </Label>
            <Textarea
              id="notes"
              placeholder="Any additional notes about this customer"
              value={formData.notes}
              onChange={e => field('notes', e.target.value)}
              rows={2}
            />
          </div>

          </div>
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t bg-background px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
            <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => onOpenChange(false)} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={loading}>
              {loading
                ? <Loader2 className="mr-2 size-4 animate-spin" />
                : editingCustomer ? 'Update Customer' : 'Save Customer'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
