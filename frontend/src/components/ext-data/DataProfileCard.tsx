import type { ReactNode } from 'react'
import { Settings } from 'lucide-react'

export function DataProfileCard({ title, snapshot, badge, extra, onSettings, settingsLabel, children }: {
  title: string; snapshot?: boolean; badge: string; extra?: ReactNode; onSettings: () => void; settingsLabel?: string; children: ReactNode
}) {
  const accent = snapshot ? 'border-blue-400/25 hover:border-blue-400/45 from-blue-400/[0.07]' : 'border-amber-400/25 hover:border-amber-400/45 from-amber-400/[0.07]'
  return <section aria-label={title} className={`relative flex min-w-0 flex-col rounded-card border bg-gradient-to-b via-surface to-surface transition-colors duration-300 ${accent}`}>
    <div className={`pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent to-transparent ${snapshot ? 'via-blue-400/60' : 'via-amber-400/60'}`} />
    <div className="flex items-start justify-between gap-2 px-4 pt-4"><div className="min-w-0 flex-1">
      <h3 className="truncate text-sm font-medium text-foreground" title={title}>{title}</h3>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className={`whitespace-nowrap rounded-md px-1.5 py-1 text-[10px] font-medium leading-none ${snapshot ? 'bg-blue-500/10 text-blue-400' : 'bg-amber-500/10 text-amber-400'}`}>{badge}</span>{extra}</div>
    </div><button onClick={onSettings} aria-label={settingsLabel ?? `${title}设置`} className="shrink-0 rounded-md p-1.5 text-muted transition-colors hover:bg-elevated/70 hover:text-secondary"><Settings className="h-3.5 w-3.5" /></button></div>
    {children}
  </section>
}
