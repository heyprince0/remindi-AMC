"use client"

import {
  LayoutDashboard, Users, FileText, Wrench, Bell, History, BarChart3,
  Settings, FileCheck, Receipt, UsersRound, CreditCard, Package,
  ClipboardList, Wallet, MessageSquareWarning, BellRing,
  type LucideIcon,
} from "lucide-react"

export type NavItem = {
  title: string
  href: string
  icon: LucideIcon
}

/** Items that can never be hidden from the sidebar. */
export const LOCKED_HREFS = new Set<string>(["/", "/settings", "/billing"])

export const MEMBER_NAV_ITEMS: NavItem[] = [
  { title: "Dashboard", icon: LayoutDashboard, href: "/" },
  { title: "Customers", icon: Users, href: "/customers" },
  { title: "Contracts", icon: FileText, href: "/contracts" },
  { title: "Complaints", icon: MessageSquareWarning, href: "/complaints" },
  { title: "Quotations", icon: FileCheck, href: "/quotations" },
  { title: "Invoices", icon: Receipt, href: "/invoices" },
  { title: "Delivery Challans", icon: FileText, href: "/delivery-challans" },
  { title: "Work Reports", icon: ClipboardList, href: "/daily-work-reports" },
  { title: "Technicians", icon: Wrench, href: "/technicians" },
  { title: "Inventory", icon: Package, href: "/stocks" },
  { title: "Service Alerts", icon: Bell, href: "/alerts" },
  { title: "Notifications", icon: BellRing, href: "/notifications" },
  { title: "Service History", icon: History, href: "/history" },
  { title: "Reports", icon: BarChart3, href: "/reports" },
]

export const ADMIN_ONLY_NAV_ITEMS: NavItem[] = [
  { title: "Settings", icon: Settings, href: "/settings" },
  { title: "Team", icon: UsersRound, href: "/team" },
  { title: "Billing & Subscription", icon: CreditCard, href: "/billing" },
]

export const TECHNICIAN_NAV_ITEMS: NavItem[] = [
  { title: "Work Reports", icon: ClipboardList, href: "/daily-work-reports" },
  { title: "My Services", icon: Bell, href: "/technician-alerts" },
  { title: "Notifications", icon: BellRing, href: "/notifications" },
  { title: "Complaints", icon: MessageSquareWarning, href: "/complaints" },
  { title: "My Expenses", icon: Wallet, href: "/technician-expenses" },
]

export function getNavItemsForRole(role?: string | null): NavItem[] {
  if (role === "admin") return [...MEMBER_NAV_ITEMS, ...ADMIN_ONLY_NAV_ITEMS]
  if (role === "technician") return TECHNICIAN_NAV_ITEMS
  return MEMBER_NAV_ITEMS
}
