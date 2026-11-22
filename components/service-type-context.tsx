"use client"

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"

// ─── Types ───────────────────────────────────────────────────────────────────

type ServiceTypeContextValue = {
  /** All service types the org has selected, e.g. ["Lift", "AC"] */
  serviceTypes: string[]
  /** First selected service type, or null if none saved yet */
  primaryServiceType: string | null
  /** True while the initial fetch is in flight */
  loading: boolean
}

// ─── Context ─────────────────────────────────────────────────────────────────

const ServiceTypeContext = createContext<ServiceTypeContextValue>({
  serviceTypes: [],
  primaryServiceType: null,
  loading: true,
})

// ─── Provider ─────────────────────────────────────────────────────────────────

export function ServiceTypeProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth()
  const [serviceTypes, setServiceTypes] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Wait until auth resolves so we have a stable user.id
    if (authLoading) return

    if (!user?.id) {
      setLoading(false)
      return
    }

    const load = async () => {
      const { data } = await supabase
        .from("profiles")
        .select("service_types")
        .eq("id", user.id)
        .single()

      setServiceTypes(data?.service_types ?? [])
      setLoading(false)
    }

    load()
  }, [user?.id, authLoading])

  return (
    <ServiceTypeContext.Provider
      value={{
        serviceTypes,
        primaryServiceType: serviceTypes[0] ?? null,
        loading,
      }}
    >
      {children}
    </ServiceTypeContext.Provider>
  )
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useServiceType(): ServiceTypeContextValue {
  return useContext(ServiceTypeContext)
}
