"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import {
  Bell,
  FileCheck,
  FileText,
  LayoutDashboard,
  Package,
  UserCircle,
  Users,
  Wallet,
  ClipboardList,
  MessageSquareWarning,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"

interface NavigationItem {
  href: string
  label: string
  icon: LucideIcon
}

const memberNavItems: readonly NavigationItem[] = [
  { href: "/",           label: "Dashboard", icon: LayoutDashboard },
  { href: "/contracts",  label: "Contracts",  icon: FileText        },
  { href: "/customers",  label: "Customers",  icon: Users           },
  { href: "/alerts",     label: "Alerts",     icon: Bell            },
  { href: "/stocks",     label: "Inventory",  icon: Package         },
  { href: "/quotations", label: "Quotations", icon: FileCheck       },
]

function isActiveRoute(pathname: string, href: string): boolean {
  return href === "/" ? pathname === href : pathname.startsWith(href)
}

export function MobileBottomNav() {
  const pathname = usePathname()
  const { user } = useAuth()
  const [userRole, setUserRole] = useState<string | null>(null)
  const [roleLoaded, setRoleLoaded] = useState(false)
  const [linkedTechId, setLinkedTechId] = useState<string | null>(null)

  useEffect(() => {
    if (!user?.id) {
      setRoleLoaded(true)
      return
    }
    supabase
      .from("memberships")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!error && data?.role) {
          setUserRole(data.role)
        }
        setRoleLoaded(true)
      })
  }, [user?.id])

  // Technicians: resolve their linked technician id so we can link to their profile
  useEffect(() => {
    if (userRole !== "technician" || !user?.id) return
    supabase
      .from("technicians")
      .select("id")
      .eq("linked_user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.id) setLinkedTechId(data.id)
      })
  }, [userRole, user?.id])

  // Prevent flashing the wrong nav while role is loading
  if (user?.id && !roleLoaded) {
    return null
  }

  const isTechnician = userRole === "technician"

  const navItems: readonly NavigationItem[] = isTechnician
    ? [
        { href: "/technician-alerts",   label: "Services", icon: Bell          },
        { href: "/complaints",          label: "Complaints", icon: MessageSquareWarning },
        { href: "/daily-work-reports",  label: "Reports",  icon: ClipboardList },
        { href: "/technician-expenses", label: "Expenses", icon: Wallet        },
        {
          href: linkedTechId ? `/technicians/${linkedTechId}` : "/technicians",
          label: "Profile",
          icon: UserCircle,
        },
      ]
    : memberNavItems

  return (
    <nav
      aria-label="Mobile navigation"
      className={cn(
        "fixed inset-x-0 bottom-0 z-50 md:hidden",
        "bg-background/90 backdrop-blur-xl",
        "border-t border-border/50",
        "pb-[env(safe-area-inset-bottom)]",
        "shadow-[0_-1px_24px_rgba(0,0,0,0.07)]",
      )}
    >
      <div className="flex h-16 w-full items-center">
        {navItems.map(({ href, label, icon: Icon }) => {
          const isActive = isActiveRoute(pathname, href)

          return (
            <Link
              key={label}
              href={href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center justify-center h-full",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                "transition-colors duration-150",
              )}
            >
              {/* Pill wraps icon — expands softly on active */}
              <span
                className={cn(
                  "flex flex-col items-center justify-center gap-1 rounded-2xl transition-all duration-200 ease-out",
                  isActive
                    ? "bg-primary/10 px-3 py-1.5"
                    : "px-3 py-1.5",
                )}
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "shrink-0 transition-all duration-200",
                    isActive
                      ? "size-[19px] text-primary"
                      : "size-[19px] text-muted-foreground",
                  )}
                  strokeWidth={isActive ? 2.3 : 1.8}
                />

                {/* Label only renders for active item */}
                <span
                  className={cn(
                    "overflow-hidden transition-all duration-200 ease-out leading-none text-primary font-semibold tracking-tight",
                    isActive
                      ? "max-h-4 opacity-100 text-[9.5px]"
                      : "max-h-0 opacity-0 text-[9.5px]",
                  )}
                >
                  {label}
                </span>
              </span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

export default MobileBottomNav
