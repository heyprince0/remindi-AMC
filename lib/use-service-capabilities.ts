// lib/use-service-capabilities.ts
'use client'

import { useServiceType } from '@/lib/service-type-context'
import { SERVICE_CAPABILITIES, type ServiceCapabilities } from '@/lib/service-config'

export function useServiceCapabilities() {
  const { primaryServiceType, serviceTypes, loading } = useServiceType()

  const caps: ServiceCapabilities =
    (primaryServiceType && SERVICE_CAPABILITIES[primaryServiceType]) ||
    SERVICE_CAPABILITIES.Other

  return {
    loading,
    primaryServiceType,
    serviceTypes,
    caps,
    /** true if the org offers this service at all */
    offers: (t: string) => serviceTypes.includes(t),
  }
}
