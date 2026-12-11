"use client"

// ─── CustomerLookup ───────────────────────────────────────────────────────────
// Shared customer name input with autocomplete, used by the Complaints,
// Quotation and Invoice forms.
//   - Live ilike search on `customers` for the org (220 ms debounce, 8 results)
//   - Picking a result calls onSelect with the customer
//   - When no customer has exactly the typed name, offers to add it as a new
//     customer (opens AddCustomerModal prefilled, then selects the new customer)
//   - Typing a name without picking one is still allowed; pages that need a
//     real customer check `selectedId` themselves

import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { AddCustomerModal } from "@/components/add-customer-modal"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { usePlanLimits } from "@/lib/hooks/use-plan-limits"
import { Search, X, UserPlus } from "lucide-react"
import { toast } from "sonner"

export interface CustomerLookupRecord {
  id: string
  name: string
  phone: string | null
  address: string | null
}

interface CustomerLookupProps {
  value: string
  onChange: (name: string) => void
  onSelect: (customer: CustomerLookupRecord) => void
  onClear: () => void
  orgId: string | null
  selectedId: string | null
  /** id of the <input>, for the page's <Label htmlFor> */
  id?: string
  placeholder?: string
}

export function CustomerLookup({
  value,
  onChange,
  onSelect,
  onClear,
  orgId,
  selectedId,
  id = "customer-name",
  placeholder = "Type customer name to search…",
}: CustomerLookupProps) {
  const { user } = useAuth()
  const { maxCustomers, currentCustomerCount, status, isLoading: limitsLoading, refetch } = usePlanLimits(orgId)

  const [results, setResults] = useState<CustomerLookupRecord[]>([])
  const [open, setOpen] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestQueryRef = useRef("")

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
  }, [])

  const search = async (query: string) => {
    const q = query.trim()
    latestQueryRef.current = q
    if (!orgId || q.length < 1) {
      setResults([])
      setOpen(false)
      return
    }
    setFetching(true)
    try {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name, phone, address")
        .eq("org_id", orgId)
        .ilike("name", `%${q}%`)
        .order("name", { ascending: true })
        .limit(8)

      if (error) throw error
      // Ignore answers to an older query that arrive late
      if (latestQueryRef.current !== q) return
      setResults((data as CustomerLookupRecord[]) ?? [])
      setOpen(true)
    } catch {
      // silent — user can still type manually
    } finally {
      setFetching(false)
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    onChange(val)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => search(val), 220)
  }

  const handleSelect = (customer: CustomerLookupRecord) => {
    onSelect(customer)
    setOpen(false)
    setResults([])
  }

  const typed = value.trim()
  const hasExactMatch = results.some((c) => c.name.trim().toLowerCase() === typed.toLowerCase())
  const showAddOption = !!orgId && !!user && typed.length >= 1 && !fetching && !hasExactMatch

  const handleAddClick = () => {
    if (limitsLoading) {
      toast.error("Checking your plan status, please try again in a moment...")
      return
    }
    if (status === "expired" || status === "cancelled") {
      toast.error("Your plan has expired. Renew it to add customers.")
      return
    }
    if (maxCustomers > 0 && currentCustomerCount + 1 > maxCustomers) {
      toast.error(`Your plan allows ${maxCustomers} customers. Upgrade to add more.`)
      return
    }
    setOpen(false)
    setAddOpen(true)
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          id={id}
          value={value}
          onChange={handleChange}
          onFocus={() => typed.length >= 1 && (results.length > 0 || showAddOption) && setOpen(true)}
          placeholder={placeholder}
          className="pl-9 pr-9"
          autoComplete="off"
        />
        {(value || selectedId) && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear customer"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            tabIndex={-1}
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {open && typed.length >= 1 && (results.length > 0 || showAddOption || !fetching) && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md overflow-hidden">
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); handleSelect(c) }}
              className="flex flex-col w-full text-left px-3 py-2.5 text-sm hover:bg-accent transition-colors border-b border-border last:border-0"
            >
              <span className="font-medium text-foreground">{c.name}</span>
              <span className="text-xs text-muted-foreground mt-0.5 truncate">
                {[c.phone, c.address].filter(Boolean).join(" · ") || "—"}
              </span>
            </button>
          ))}

          {results.length === 0 && !fetching && (
            <div className="px-3 py-2.5 text-sm text-muted-foreground border-b border-border last:border-0">
              No customers found.
            </div>
          )}

          {showAddOption && (
            <button
              type="button"
              onMouseDown={(e) => { e.preventDefault(); handleAddClick() }}
              className="flex w-full items-center gap-2 text-left px-3 py-2.5 text-sm font-medium text-primary hover:bg-accent transition-colors"
            >
              <UserPlus className="size-4 shrink-0" />
              <span className="truncate">Add &ldquo;{typed}&rdquo; as a new customer</span>
            </button>
          )}
        </div>
      )}

      {/* The modal renders in a portal, but React still bubbles its submit
          event up this tree: stop it here so it never submits the page's form. */}
      <div onSubmit={(e) => e.stopPropagation()}>
        {orgId && user && (
          <AddCustomerModal
            open={addOpen}
            onOpenChange={setAddOpen}
            userId={user.id}
            orgId={orgId}
            initialName={typed}
            onSuccess={(customer) => {
              refetch()
              if (customer) {
                handleSelect({
                  id: customer.id,
                  name: customer.name,
                  phone: customer.phone ?? null,
                  address: customer.address ?? null,
                })
              }
            }}
          />
        )}
      </div>
    </div>
  )
}
