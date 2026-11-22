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
    dashboardLabel: string // e.g. "Lift Health", "AC Health"
  }
}

const DEFAULT_CAPS: ServiceCapabilities = {
  customer: { showBrand: true, showMachineName: true },
  job: { showMachineSerial: true, showAMCFrequency: true, showWarranty: true },
  invoice: { showMachineColumn: true, showBrandColumn: true },
  whatsapp: { reminderTemplateKey: 'default', completionTemplateKey: 'default' },
  ui: { showAttendanceQR: true, showAMCModule: true, dashboardLabel: 'Service Health' },
}

export const SERVICE_CAPABILITIES: Record<string, ServiceCapabilities> = {
  AC: DEFAULT_CAPS,
  'RO Water Purifier': DEFAULT_CAPS,
  CCTV: DEFAULT_CAPS,
  'Pest Control': DEFAULT_CAPS,
  Generator: DEFAULT_CAPS,
  'Fire Safety': DEFAULT_CAPS,
  UPS: DEFAULT_CAPS,
  Other: DEFAULT_CAPS,

  Lift: {
    ...DEFAULT_CAPS,
    customer: {
      showBrand: false,
      showMachineName: false,
    },
    invoice: { showMachineColumn: true, showBrandColumn: false },
    ui: { ...DEFAULT_CAPS.ui, dashboardLabel: 'Lift Health' },
  },
}
