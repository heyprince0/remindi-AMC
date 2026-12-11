import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// ─── Resilient fetch for database (REST) requests ─────────────────────────
// Without this, a request to a busy database waits up to ~2 minutes and the
// page stays on its loading spinner. Only /rest/v1/ calls are affected; auth,
// storage and realtime go through the normal fetch untouched.
//   • reads (GET/HEAD): 15 s limit, retried once on timeout / network error / 5xx
//   • writes: 30 s limit, never retried (so nothing is saved twice)
//   • identical reads that run at the same moment share one network request
const READ_TIMEOUT_MS = 15_000
const WRITE_TIMEOUT_MS = 30_000
const RETRY_DELAY_MS = 800
const RETRYABLE_STATUS = new Set([502, 503, 504, 520, 522, 524])

const inflightReads = new Map<string, Promise<Response>>()

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const callerSignal = init?.signal
  const onCallerAbort = () => controller.abort()
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort()
    else callerSignal.addEventListener('abort', onCallerAbort)
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}

async function readWithRetry(input: RequestInfo | URL, init: RequestInit | undefined): Promise<Response> {
  try {
    const res = await fetchWithTimeout(input, init, READ_TIMEOUT_MS)
    if (!RETRYABLE_STATUS.has(res.status)) return res
  } catch (err) {
    // the caller cancelled on purpose: don't retry
    if (init?.signal?.aborted) throw err
  }
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
  return fetchWithTimeout(input, init, READ_TIMEOUT_MS)
}

const resilientFetch: typeof fetch = async (input, init) => {
  const url = requestUrl(input)
  if (!url.includes('/rest/v1/')) return fetch(input, init)

  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') {
    return fetchWithTimeout(input, init, WRITE_TIMEOUT_MS)
  }

  // Requests with their own abort signal are not shared.
  if (init?.signal) return readWithRetry(input, init)

  const headers = new Headers(init?.headers)
  const key = [method, url, headers.get('authorization') || '', headers.get('accept') || '', headers.get('prefer') || ''].join('|')

  let shared = inflightReads.get(key)
  if (!shared) {
    shared = readWithRetry(input, init).finally(() => inflightReads.delete(key))
    inflightReads.set(key, shared)
  }
  const res = await shared
  return res.clone()
}

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'remindi-auth-token',
    },
    global: {
      fetch: resilientFetch,
    },
  }
)

export const signIn = async (
  email: string,
  password: string
) => {
  const { data, error } = await supabase.auth
    .signInWithPassword({ email, password })
  if (error) throw error
  return data
}

export const signUp = async (
  email: string,
  password: string
) => {
  const { data, error } = await supabase.auth
    .signUp({ email, password })
  if (error) throw error
  return data
}

export const signInWithGoogle = async () => {
  const { error } = await supabase.auth
    .signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin +
          '/auth/callback'
      }
    })
  if (error) throw error
}

export const signOut = async () => {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export const calculateNextServiceDate = (
  startDate: string,
  frequencyDays: number
): string => {
  const [year, month, day] = startDate.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (frequencyDays >= 30 && frequencyDays % 30 === 0) {
    const targetMonth = date.getMonth() + frequencyDays / 30
    date.setDate(1)
    date.setMonth(targetMonth)
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()))
  } else {
    date.setDate(date.getDate() + frequencyDays)
  }

  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const formatServiceFrequency = (frequencyDays: number): string => {
  if (frequencyDays >= 30 && frequencyDays % 30 === 0) {
    const months = frequencyDays / 30
    return `Every ${months} month${months === 1 ? '' : 's'}`
  }
  if (frequencyDays >= 7 && frequencyDays % 7 === 0) {
    const weeks = frequencyDays / 7
    return `Every ${weeks} week${weeks === 1 ? '' : 's'}`
  }
  return `Every ${frequencyDays} day${frequencyDays === 1 ? '' : 's'}`
}

export type Customer = {
  id: string
  user_id: string
  org_id: string
  name: string
  phone: string
  alternate_phone?: string | null
  email?: string | null
  address: string
  district?: string | null
  state?: string | null
  pin_code?: string | null
  brand?: string | null
  machine_name?: string | null
  notes?: string | null
  created_at: string
}

export type Contract = {
  id: string
  user_id: string
  org_id: string
  customer_id: string
  contract_name: string
  contract_type?: string | null
  frequency_days: number
  start_date: string
  next_service_date: string
  end_date?: string | null
  duration_years?: number | null
  status: string
  notes?: string | null
  location?: string | null
  icr_no?: string | null
  contracts_price?: number | null
  payment_frequency_months?: number | null
  payment_installment_amount?: number | null
  technician_id?: string | null
  assigned_technician_id?: string | null
  created_at: string
}

export type Technician = {
  id: string
  user_id: string
  org_id: string
  name: string
  phone?: string | null
  email?: string | null
  specialization?: string | null
  status?: string | null
  created_at: string
}

export type ServiceHistory = {
  id: string
  org_id: string
  contract_id: string
  technician_id?: string | null
  service_date: string
  status: string
  notes?: string | null
  price?: number | null
  photo_url?: string | null
  items_used?: Array<{ name: string; qty: number; price?: number }> | null
  customer_signature_url?: string | null
  created_at: string
}

export type Profile = {
  id: string
  full_name: string | null
  company_name: string | null
  phone: string | null
  city: string | null
  service_types: string[] | null
  whatsapp_language?: string | null
}

export const getDaysUntilService = (nextServiceDate: string): number => {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const [year, month, day] = nextServiceDate.split('-').map(Number)
  const serviceDate = new Date(year, month - 1, day)
  serviceDate.setHours(0, 0, 0, 0)
  if (isNaN(serviceDate.getTime())) return 0
  const diffTime = serviceDate.getTime() - today.getTime()
  return Math.round(diffTime / (1000 * 60 * 60 * 24))
}

export const getAuthUser = async () => {
  const { data: { user } } = await supabase.auth.getUser()
  return user
}

// Quotations
export type QuotationItem = {
  id: string
  description: string
  quantity: number
  unit_price: number
  amount: number
}

export type Quotation = {
  id: string
  user_id: string
  quote_no: string
  client_name: string
  client_address: string | null
  client_city: string | null
  client_district: string | null
  client_state: string | null
  client_pin_code: string | null
  client_gstin: string | null
  subject: string | null
  body_text: string | null
  items: QuotationItem[]
  subtotal: number
  sgst: number
  cgst: number
  grand_total: number
  include_gst: boolean
  gst_rate: number
  notes: string | null
  status: string
  valid_till: string | null
  invoice_id: string | null
  created_at: string
  updated_at: string
  is_comparative_quotation?: boolean
  comparative_details?: { label: string; value: string }[]
  comparative_attached_pages?: string[]
  payment_terms?: string | null
  order_no?: string | null
  order_date?: string | null
  discount_amount?: number
  discount_type?: string | null
  discount_value?: number
}

export type CompanyProfile = {
  id: string
  user_id: string
  org_id?: string
  company_name: string | null
  tagline: string | null
  email: string | null
  phone: string | null
  address: string | null
  city: string | null
  state: string | null
  zip_code: string | null
  gstin: string | null
  pan_number: string | null
  logo_url: string | null
  theme_color: string
  header_style?: "single_logo" | "thumbnail"
  header_thumbnail_url?: string | null
  stamp_url?: string | null
  signature_url?: string | null
  show_stamp_on_quotation?: boolean
  show_stamp_on_invoice?: boolean
  show_signature_on_quotation?: boolean
  show_signature_on_invoice?: boolean
  created_at: string
  updated_at: string
}

export type Invoice = {
  id: string
  user_id: string
  quotation_id: string | null
  invoice_no: string
  order_no: string | null
  order_date: string | null
  invoice_date: string
  due_date: string | null
  payment_terms: string | null
  payment_status: "Unpaid" | "Partial" | "Paid"
  notes: string | null
  client_name: string
  client_address: string | null
  client_district: string | null
  client_state: string | null
  client_pin_code: string | null
  subject: string | null
  body_text: string | null
  items: QuotationItem[]
  subtotal: number
  sgst: number
  cgst: number
  grand_total: number
  include_gst: boolean
  created_at: string
  updated_at: string
}

// Team Management Types
export type Organization = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

export type Membership = {
  id: string
  org_id: string
  user_id: string
  role: 'admin' | 'member' | 'technician'
  joined_at: string
}

export type Invite = {
  id: string
  org_id: string
  email: string
  role: 'admin' | 'member'
  token: string
  status: 'pending' | 'accepted' | 'revoked' | 'expired'
  inviter_id: string
  created_at: string
  expires_at: string
  accepted_at: string | null
}

export type DeliveryChallanItem = {
  sr_no: number
  particulars: string
  hsn_sac: string
  qty: number
  unit: string
}

export type DeliveryChallan = {
  id: string
  user_id: string
  org_id: string
  challan_no: string
  slip_no: string
  challan_date: string
  customer_id?: string | null
  customer_name: string
  customer_address: string | null
  subject: string | null
  body_text: string | null
  items: DeliveryChallanItem[]
  vehicle_no: string | null
  transport_mode: string | null
  eway_bill_no: string | null
  driver_name: string | null
  notes: string | null
  status: string
  deleted_at: string | null
  created_at: string
  updated_at: string
}