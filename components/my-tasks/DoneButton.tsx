'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { completeTask, Task } from './task-utils'

export function DoneButton({ task, done, onComplete, size = 'default' }: { task: Task; done: boolean; onComplete: () => void; size?: 'default' | 'large' }) {
  const [busy, setBusy] = useState(false)
  const [burst, setBurst] = useState(false)
  const mark = async (event: React.MouseEvent) => {
    event.stopPropagation()
    if (done || busy) return
    setBusy(true)
    try {
      const result = await completeTask(task)
      if (!result.alreadyDone) { setBurst(true); window.setTimeout(() => setBurst(false), 500); toast.success(`Done! +${result.xp} XP`, { icon: task.icon }); onComplete() }
      else onComplete()
    } catch { toast.error('Could not save completion. Please try again.') }
    finally { setBusy(false) }
  }
  return <div className="relative flex shrink-0 items-center justify-center">
    {burst && <><span className="pointer-events-none absolute inset-0 rounded-full bg-emerald-400/30 animate-ping" />{Array.from({length:30},(_,index)=>{const angle=index/30*Math.PI*2;const distance=28+(index%4)*8;return <span key={index} aria-hidden="true" className="task-done-particle" style={{'--particle-x':`${Math.cos(angle)*distance}px`,'--particle-y':`${Math.sin(angle)*distance}px`,'--particle-color':['#22c55e','#4f46e5','#f59e0b','#ec4899'][index%4]} as React.CSSProperties}/>})}</>}
    <Button type="button" variant="ghost" aria-label={done ? `${task.title} completed` : `Mark ${task.title} done`} aria-pressed={done} disabled={busy || done} onClick={mark} className={`relative rounded-full border-2 transition-all duration-300 ${size === 'large' ? 'size-16' : 'size-12'} ${done ? 'border-emerald-500 bg-emerald-500 text-white hover:bg-emerald-600' : 'border-border text-muted-foreground hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600'} ${busy ? 'animate-pulse' : ''} ${burst ? 'animate-task-done-pop' : ''}`}>
      <Check className={size === 'large' ? 'size-7' : 'size-5'} />
    </Button>
  </div>
}
