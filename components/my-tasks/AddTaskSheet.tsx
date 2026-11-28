'use client'

import { useEffect, useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Slider } from '@/components/ui/slider'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { Frequency, Priority, Task } from './task-utils'

const icons = ['✅','🎯','📚','💪','💧','🧘','🏃','✍️','🧹','🌱','🎨','💼','🧠','🍎','🌙','☀️','🎵','🛠️','🚴','📝','📞','⭐','🏠','🚀']
const colors = ['#4f46e5','#10b981','#f59e0b','#f43f5e','#0ea5e9','#8b5cf6','#f97316','#14b8a6']
const weekdays = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
type FormData = { title:string; description:string; frequency:Frequency; week_day:number; month_day:number; priority:Priority; icon:string; color:string; target_streak:number; xp_per_completion:number }
const initial: FormData = { title:'', description:'', frequency:'daily', week_day:1, month_day:1, priority:'medium', icon:'✅', color:colors[0], target_streak:7, xp_per_completion:10 }
export function AddTaskSheet({ open, onOpenChange, task, userId, orgId, onSaved }: { open:boolean; onOpenChange:(open:boolean)=>void; task?:Task|null; userId:string; orgId:string; onSaved:()=>void }) {
  const [form,setForm]=useState<FormData>(initial); const [saving,setSaving]=useState(false)
  useEffect(()=>{ if(open) setForm(task?{title:task.title,description:task.description??'',frequency:task.frequency,week_day:task.week_day??1,month_day:task.month_day??1,priority:task.priority,icon:task.icon,color:task.color,target_streak:task.target_streak,xp_per_completion:task.xp_per_completion}:initial) },[open,task])
  const update=(key:keyof FormData,value:FormData[keyof FormData])=>setForm(old=>({...old,[key]:value}))
  const save=async()=>{if(!form.title.trim())return;setSaving(true);const payload={...form,title:form.title.trim(),description:form.description.trim()||null,week_day:form.frequency==='weekly'?form.week_day:null,month_day:form.frequency==='monthly'?form.month_day:null,updated_at:new Date().toISOString()};try{const result=task?await supabase.from('my_tasks').update(payload).eq('id',task.id).eq('user_id',userId):await supabase.from('my_tasks').insert({...payload,user_id:userId,org_id:orgId});if(result.error)throw result.error;toast.success(task?'Task updated':'Task added');onOpenChange(false);onSaved()}catch{toast.error('Could not save task. Please try again.')}finally{setSaving(false)}}
  return <Sheet open={open} onOpenChange={onOpenChange}><SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg"><SheetHeader><SheetTitle>{task?'Edit task':'Add a task'}</SheetTitle><SheetDescription>Build a routine, one small win at a time.</SheetDescription></SheetHeader><div className="mt-6 flex flex-col gap-5">
    <label className="flex flex-col gap-2 text-sm font-medium">Title <span className="text-xs font-normal text-muted-foreground">{form.title.length}/60</span><Input maxLength={60} value={form.title} onChange={e=>update('title',e.target.value)} placeholder="e.g. Plan tomorrow"/></label>
    <label className="flex flex-col gap-2 text-sm font-medium">Description <Textarea rows={3} value={form.description} onChange={e=>update('description',e.target.value)} placeholder="Add a little context (optional)"/></label>
    <div><p className="mb-2 text-sm font-medium">Frequency</p><div className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">{(['daily','weekly','monthly','one_time'] as Frequency[]).map(f=><Button key={f} type="button" size="sm" variant={form.frequency===f?'default':'ghost'} className="px-1 text-xs capitalize" onClick={()=>update('frequency',f)}>{f.replace('_',' ')}</Button>)}</div></div>
    {form.frequency==='weekly'&&<div><p className="mb-2 text-sm font-medium">Repeat on</p><div className="flex flex-wrap gap-2">{weekdays.map((d,i)=><Button key={d} type="button" size="sm" variant={form.week_day===i?'default':'outline'} onClick={()=>update('week_day',i)}>{d}</Button>)}</div></div>}
    {form.frequency==='monthly'&&<label className="flex flex-col gap-2 text-sm font-medium">Day of month <Select value={String(form.month_day)} onValueChange={v=>update('month_day',Number(v))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{Array.from({length:31},(_,i)=><SelectItem key={i+1} value={String(i+1)}>{i+1}</SelectItem>)}</SelectContent></Select></label>}
    <div><p className="mb-2 text-sm font-medium">Priority</p><div className="flex gap-2">{(['low','medium','high'] as Priority[]).map((p,i)=><Button key={p} type="button" variant={form.priority===p?'default':'outline'} onClick={()=>update('priority',p)}><span className={`mr-2 size-2 rounded-full ${['bg-emerald-500','bg-amber-500','bg-rose-500'][i]}`}/>{p}</Button>)}</div></div>
    <div><p className="mb-2 text-sm font-medium">Choose an icon</p><div className="grid grid-cols-6 gap-2">{icons.map(icon=><button type="button" key={icon} aria-label={`Choose ${icon}`} aria-pressed={form.icon===icon} onClick={()=>update('icon',icon)} className={`rounded-lg border p-2 text-xl ${form.icon===icon?'border-primary bg-primary/10':'border-border'}`}>{icon}</button>)}</div></div>
    <div><p className="mb-2 text-sm font-medium">Color</p><div className="flex gap-3">{colors.map(color=><button type="button" key={color} aria-label={`Choose ${color}`} aria-pressed={form.color===color} onClick={()=>update('color',color)} className={`size-8 rounded-full border-2 ${form.color===color?'border-foreground':'border-transparent'}`} style={{backgroundColor:color}}/>)}</div></div>
    <div><div className="mb-2 flex justify-between text-sm font-medium"><span>Target streak</span><Badge variant="secondary">Goal: {form.target_streak} days</Badge></div><Slider min={3} max={90} step={1} value={[form.target_streak]} onValueChange={v=>update('target_streak',v[0])}/></div>
    <label className="flex flex-col gap-2 text-sm font-medium">XP per completion <Select value={String(form.xp_per_completion)} onValueChange={v=>update('xp_per_completion',Number(v))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{[5,10,20,50].map(n=><SelectItem key={n} value={String(n)}>{n} XP</SelectItem>)}</SelectContent></Select></label>
    <Button className="w-full" disabled={!form.title.trim()||saving} onClick={save}>{saving?'Saving…':'Save Task'}</Button>
  </div></SheetContent></Sheet>
}
