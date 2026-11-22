// lib/service-config.ts

export const SERVICE_TYPES = [
  'AC', 'Lift', 'RO Water Purifier', 'CCTV',
  'Pest Control', 'Generator', 'Fire Safety', 'UPS', 'Other',
] as const

export type ServiceType = typeof SERVICE_TYPES[number]

export type ServiceCapabilities = {
  /** Customer form */
  customer: {
    showBrand: boolean
    showMachineName: boolean
    brandPlaceholder?: string
    machinePlaceholder?: string
  }
  /** Job / AMC form */
  job: {
    showMachineSerial: boolean
    showAMCFrequency: boolean
    showWarranty: boolean
  }
  /** Invoice / PDF */
  invoice: {
    showMachineColumn: boolean
    showBrandColumn: boolean
  }
  /** WhatsApp templates */
  whatsapp: {
    reminderTemplateKey: string
    completionTemplateKey: string
  }
  /** Sidebar / dashboard */
  ui: {
    showAttendanceQR: boolean
    showAMCModule: boolean
    dashboardLabel: string
  }
}

const DEFAULT_CAPS: ServiceCapabilities = {
  // ⬇ Brand & machine are hidden by default — only RO opts in below
  customer: { showBrand: false, showMachineName: false },
  job: { showMachineSerial: true, showAMCFrequency: true, showWarranty: true },
  invoice: { showMachineColumn: false, showBrandColumn: false },
  whatsapp: { reminderTemplateKey: 'default', completionTemplateKey: 'default' },
  ui: { showAttendanceQR: true, showAMCModule: true, dashboardLabel: 'Service Health' },
}

export const SERVICE_CAPABILITIES: Record<string, ServiceCapabilities> = {
  AC: DEFAULT_CAPS,
  Lift: DEFAULT_CAPS,
  CCTV: DEFAULT_CAPS,
  'Pest Control': DEFAULT_CAPS,
  Generator: DEFAULT_CAPS,
  'Fire Safety': DEFAULT_CAPS,
  UPS: DEFAULT_CAPS,
  Other: DEFAULT_CAPS,

  // ⬇ RO is the ONLY service that collects brand + machine
  'RO Water Purifier': {
    ...DEFAULT_CAPS,
    customer: {
      showBrand: true,
      showMachineName: true,
      brandPlaceholder: 'e.g. Kent, Aquaguard, Livpure',
      machinePlaceholder: 'e.g. RO-01, Grand Plus',
    },
  },
}
