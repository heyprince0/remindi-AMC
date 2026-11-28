'use client'

import { useEffect, useState } from 'react'
import { Lock, Trophy } from 'lucide-react'
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { supabase } from '@/lib/supabase'
import { BadgeRecord, dateLabel } from './task-utils'

const catalogue = [
  ['first_completion','First Step','🎯',1],['streak_3','On Fire','🔥',3],['streak_7','Week Warrior','⚡',7],['streak_14','Fortnight','🏆',14],['streak_30','Monthly Master','💎',30],['century','Century','💯',100],['perfect_week','Perfect Week','🌟',7],['task_master','Task Master','👑',10],
] as const
export function BadgesDrawer({ open, onOpenChange, userId, earned }: { open: boolean; onOpenChange: (open: boolean) => void; userId: string; earned?: BadgeRecord[] }) {
  const [badges, setBadges] = useState<BadgeRecord[]>(earned ?? [])
  useEffect(() => { if (open) supabase.from('my_task_badges').select('id,badge_type,badge_label,badge_icon,earned_at,task_id').eq('user_id', userId).order('earned_at',{ascending:false}).then(({data}) => { if (data) setBadges(data as BadgeRecord[]) }) }, [open,userId])
  const byType = new Map(badges.map(b => [b.badge_type,b]))
  return <Drawer open={open} onOpenChange={onOpenChange}><DrawerContent><div className="mx-auto w-full max-w-3xl"><DrawerHeader><DrawerTitle className="flex items-center gap-2"><Trophy className="size-5 text-amber-500"/>Your Achievements</DrawerTitle><DrawerDescription>Every small win adds up. Keep your streak alive.</DrawerDescription></DrawerHeader><div className="grid max-h-[65vh] grid-cols-2 gap-3 overflow-y-auto px-4 pb-8 sm:grid-cols-4">{catalogue.map(([type,label,icon,target]) => { const item=byType.get(type); return <div key={type} className={`rounded-xl border p-4 text-center ${item?'border-amber-200 bg-amber-50':'bg-muted/40 grayscale'}`}><div className="text-3xl">{item?icon:<Lock className="mx-auto size-7 text-muted-foreground"/>}</div><p className="mt-2 font-semibold">{label}</p><p className="mt-1 text-xs text-muted-foreground">{item?dateLabel(item.earned_at.slice(0,10)):`Complete ${target} more`}</p></div>})}</div></div></DrawerContent></Drawer>
}
