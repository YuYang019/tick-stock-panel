import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import type { ObservationSource } from '@/lib/api'
import { METRIC_GUIDES } from './guide'

const PRICE_GUIDES: Record<string, string> = {
  index: '指数每日收盘点位。比较不同指数的区间走势时可将纵轴设为定基 100。',
  stock: '个股前复权收盘价，已把分红送转摊平，不是当日真实成交价。适合看走势和涨跌幅，不适合当作实际买卖价。',
  etf: 'ETF 前复权收盘价，已把分红摊平，不是当日真实成交价。适合看走势和涨跌幅。',
}

export function HelpTip({ source, description, label = '指标含义', compact = false }: { source: ObservationSource; description?: string; label?: string; compact?: boolean }) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const touch = useRef(false)
  const [open, setOpen] = useState(false)
  const guide = METRIC_GUIDES[source.field]
  const explanation = source.kind === 'market' ? description : PRICE_GUIDES[source.kind]

  useLayoutEffect(() => {
    if (!open || !anchor.current || !bubble.current) return
    const place = () => {
      if (!anchor.current || !bubble.current) return
      const rect = anchor.current.getBoundingClientRect()
      const margin = 8
      const height = bubble.current.offsetHeight
      bubble.current.style.left = `${Math.max(margin, Math.min(rect.left, window.innerWidth - bubble.current.offsetWidth - margin))}px`
      const top = rect.bottom + height <= window.innerHeight - margin ? rect.bottom : rect.top - height
      bubble.current.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, guide, explanation])

  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape'
        : event.target instanceof Node && !anchor.current?.contains(event.target) && !bubble.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', close)
    document.addEventListener('pointerdown', close)
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close) }
  }, [open])

  if (!guide && !explanation) return null
  return <>
    <button ref={anchor} type="button" aria-label={label} aria-describedby={open ? id : undefined}
      className={`inline-flex min-h-9 shrink-0 items-center justify-center rounded-input text-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${compact ? 'w-7 sm:w-9' : 'min-w-9'}`}
      onPointerDown={event => { touch.current = event.pointerType === 'touch' }}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setOpen(true) }}
      onPointerLeave={event => {
        if (event.pointerType !== 'touch' && !(event.relatedTarget instanceof Node && bubble.current?.contains(event.relatedTarget))) setOpen(false)
      }}
      onFocus={() => { if (!touch.current) setOpen(true) }} onBlur={() => setOpen(false)}
      onClick={() => { if (touch.current) setOpen(current => !current); else setOpen(true); touch.current = false }}>
      <Info size={16} aria-hidden="true" />
    </button>
    {open && createPortal(
      <span ref={bubble} id={id} role="tooltip"
        className="fixed z-[70] block max-h-[calc(100dvh-1rem)] w-72 max-w-[calc(100vw-1rem)] space-y-1 overflow-auto rounded-md border border-border bg-surface px-3 py-2 text-xs leading-relaxed text-foreground shadow-lg"
        onPointerLeave={event => {
          if (event.pointerType !== 'touch' && !(event.relatedTarget instanceof Node && anchor.current?.contains(event.relatedTarget))) setOpen(false)
        }}>
        {guide ? <>
          <span className="block">{guide.meaning}</span>
          {guide.high && <span className="block text-secondary">{guide.high}</span>}
          {guide.low && <span className="block text-secondary">{guide.low}</span>}
        </> : <span className="block">{explanation}</span>}
      </span>,
      document.body,
    )}
  </>
}
