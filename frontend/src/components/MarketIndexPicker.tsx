import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { api, type MarketIndexPair } from '@/lib/api'
import { QK } from '@/lib/queryKeys'

export function useMarketIndexChoices(enabled: boolean) {
  return useQuery({
    queryKey: QK.regimeObservationIndices,
    queryFn: () => api.regimeObservationIndices(),
    staleTime: 5 * 60_000,
    enabled,
  })
}

export function MarketIndexPicker({ pair, onChange, choices }: {
  pair?: MarketIndexPair
  onChange: (pair: MarketIndexPair) => void
  choices: ReturnType<typeof useMarketIndexChoices>
}) {
  if (choices.isError) {
    return <p role="alert" className="text-xs text-danger">指数清单加载失败 <button type="button" onClick={() => choices.refetch()}>重试</button></p>
  }
  if (!pair || !choices.data) return <p role="status" className="text-xs text-muted">正在加载指数清单…</p>
  const { indices } = choices.data
  const fields = [
    { field: 'index_symbol', other: 'benchmark_symbol', label: '观察指数' },
    { field: 'benchmark_symbol', other: 'index_symbol', label: '比较基准' },
  ] as const
  return (
    <div className="flex flex-wrap gap-2">
      {fields.map(({ field, other, label }) => (
        <IndexSelect key={field} label={label} value={pair[field]} unavailable={pair[other]}
          indices={indices} onSelect={symbol => onChange({ ...pair, [field]: symbol })} />
      ))}
    </div>
  )
}

const normalizeSearch = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

export function IndexSelect({ label, value, unavailable, indices, onSelect, onOpenChange }: {
  label: string
  value: string
  unavailable: string
  indices: { symbol: string; name: string }[]
  onSelect: (symbol: string) => void
  onOpenChange?: (open: boolean) => void
}) {
  const id = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>()
  const selected = indices.find(item => item.symbol === value) ?? { symbol: value, name: value }
  const term = normalizeSearch(query)
  const results = open ? [...indices].sort((left, right) => Number(right.symbol === value) - Number(left.symbol === value)).filter(({ symbol, name }) => (
    normalizeSearch(name).includes(term) || normalizeSearch(symbol).includes(term)
  )) : []
  const optionId = (symbol: string) => `${id}-${symbol}`

  const close = () => { setOpen(false); onOpenChange?.(false) }
  const select = (symbol: string) => {
    if (symbol === unavailable) return
    close()
    if (symbol !== value) onSelect(symbol)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      const match = results.find(item => item.symbol === active && item.symbol !== unavailable)
        ?? results.find(item => item.symbol !== unavailable)
      if (match) select(match.symbol)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const available = results.filter(item => item.symbol !== unavailable)
    if (!available.length) return
    const current = available.findIndex(item => item.symbol === active)
    const next = event.key === 'ArrowDown'
      ? (current + 1) % available.length
      : (current < 0 ? available.length - 1 : (current - 1 + available.length) % available.length)
    const { symbol } = available[next]
    setActive(symbol)
    document.getElementById(optionId(symbol))?.scrollIntoView?.({ block: 'nearest' })
  }

  return (
    <div className="flex min-w-0 max-w-full items-center gap-1.5 text-xs text-secondary">
      <span className="shrink-0">{label}</span>
      <button type="button" aria-label={label} aria-describedby={`${id}-value`} aria-haspopup="dialog"
        aria-expanded={open}
        onClick={event => {
          event.currentTarget.focus()
          setQuery('')
          setActive(undefined)
          setOpen(true)
          onOpenChange?.(true)
        }}
        className="flex h-9 min-w-0 items-center gap-1.5 rounded-input border border-border bg-base px-2 text-foreground transition-colors hover:border-accent/50 focus-visible:border-accent sm:h-7 sm:max-w-64">
        <span id={`${id}-value`} className="truncate" title={selected.name === value ? value : `${selected.name}（${value}）`}>
          {selected.name === value ? value : `${selected.name}（${value}）`}
        </span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      </button>

      {open && createPortal(
        <Modal onClose={close} labelledBy={`${id}-title`} initialFocusRef={searchRef}
          overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm"
          panelClassName="mx-3 flex h-[min(26rem,80dvh)] w-full max-w-sm flex-col overflow-hidden rounded-card border border-border bg-surface shadow-xl">
          <div className="shrink-0 space-y-2 border-b border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <h2 id={`${id}-title`} className="text-sm font-medium text-foreground">选择{label}</h2>
              <button type="button" aria-label="关闭" title="关闭" onClick={() => setOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-btn text-muted hover:bg-elevated hover:text-foreground">
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
            <div className="flex h-10 items-center gap-2 rounded-input border border-border bg-base px-2.5 focus-within:border-accent/60">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
              <input ref={searchRef} role="combobox" aria-label={`搜索${label}`} aria-expanded="true"
                aria-controls={`${id}-results`} aria-autocomplete="list"
                aria-activedescendant={active && results.some(item => item.symbol === active) ? optionId(active) : undefined}
                autoComplete="off" placeholder="搜索名称或代码…" value={query}
                onChange={event => { setQuery(event.target.value); setActive(undefined) }} onKeyDown={handleKeyDown}
                className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted sm:text-sm" />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            <ul id={`${id}-results`} role="listbox" aria-label={label}>
              {results.map(({ symbol, name }) => {
                const disabled = symbol === unavailable
                return (
                  <li key={symbol} id={optionId(symbol)} role="option" aria-selected={symbol === value}
                    aria-disabled={disabled || undefined} onClick={() => select(symbol)}
                    className={`flex min-h-10 items-center gap-2 rounded-btn px-2.5 py-1.5 text-sm ${
                      disabled ? 'cursor-not-allowed text-muted opacity-60'
                        : active === symbol ? 'cursor-pointer bg-elevated text-foreground'
                          : symbol === value ? 'cursor-pointer bg-accent/10 text-accent' : 'cursor-pointer text-foreground hover:bg-elevated'
                    }`}>
                    <span className="min-w-0 flex-1 break-words">{name}</span>
                    {name !== symbol && <span className="shrink-0 font-mono text-xs text-muted">{symbol}</span>}
                    {symbol === value && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />}
                  </li>
                )
              })}
            </ul>
            {!results.length && <p role="status" className="px-3 py-6 text-center text-xs text-muted">没有匹配的指数</p>}
          </div>
        </Modal>, document.body,
      )}
    </div>
  )
}
