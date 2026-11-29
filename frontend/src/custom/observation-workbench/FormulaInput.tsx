import { useId, useRef, useState } from 'react'
import type { ObservationCatalog, ObservationFormulaCheck } from '@/lib/api'
import { buttonClass, inputClass } from './ui'

export function FormulaInput({ label, value, inputs, functions, check, onChange, children, compact }: {
  label: string
  value: string
  inputs: string[]
  functions: ObservationCatalog['functions']
  check?: ObservationFormulaCheck
  onChange: (value: string) => void
  children?: React.ReactNode
  compact?: boolean
}) {
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [focused, setFocused] = useState(false)
  const [caret, setCaret] = useState(0)
  const prefix = value.slice(0, caret).match(/[a-z][a-z0-9_]*$/i)?.[0] ?? ''
  const suggestions = [
    ...inputs.map(name => ({ name, signature: name, insert: name })),
    ...functions.map(({ name, parameters }) => ({ name, signature: `${name}(${parameters.join(', ')})`, insert: `${name}()` })),
  ].filter(item => prefix && item.name.startsWith(prefix) && item.name !== prefix).slice(0, 8)
  const error = check?.errors[0]
  const offset = Math.min(error?.offset ?? 0, value.length)
  const token = value.slice(offset).match(/^[a-z_][a-z0-9_]*/i)?.[0] ?? value[offset] ?? '∎'

  function complete(item: (typeof suggestions)[number]) {
    const start = caret - prefix.length
    const tail = value.slice(caret).replace(/^[a-z0-9_]*/i, '')
    const insert = tail.startsWith('(') ? item.name : item.insert
    onChange(value.slice(0, start) + insert + tail)
    const next = start + insert.length - (insert.endsWith('()') ? 1 : 0)
    setCaret(next)
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(next, next) })
  }

  return <div className={compact ? 'min-w-0' : 'min-w-0 space-y-1'}>
    <div className={compact ? 'sr-only' : 'flex items-center justify-between gap-2'}><label htmlFor={id}>{label}</label>{children}</div>
    <textarea ref={field} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} spellCheck={false}
      rows={compact ? 1 : 2} wrap={compact ? 'off' : undefined} maxLength={400}
      className={`${inputClass} block w-full font-mono ${compact ? 'resize-none py-1.5' : 'h-auto resize-y py-2 md:h-auto'} ${error ? 'border-danger' : ''}`}
      placeholder={compact ? (label.endsWith('左公式') ? '左公式' : '右值或公式') : undefined}
      value={value} onFocus={event => { setFocused(true); setCaret(event.currentTarget.selectionStart) }} onBlur={() => setFocused(false)}
      onSelect={event => setCaret(event.currentTarget.selectionStart)} onChange={event => { setCaret(event.target.selectionStart); onChange(event.target.value) }}
      onKeyDown={event => { if (event.key === 'Tab' && !event.shiftKey && focused && suggestions.length) { event.preventDefault(); complete(suggestions[0]) } }} />
    {focused && suggestions.length > 0 && <div className="flex flex-wrap gap-1" aria-label="公式补全">
      {suggestions.map(item => <button key={item.name} type="button" className={`${buttonClass} font-mono`}
        onMouseDown={event => event.preventDefault()} onClick={() => complete(item)}>{item.signature}</button>)}
    </div>}
    {focused && !compact && <p className="text-xs text-secondary">滚动窗口内每个交易日都须有有效读数。函数补全可用 Tab 选中。</p>}
    {error ? <div id={`${id}-error`} role="alert" className="space-y-1 text-sm text-danger">
      <p>{error.message}（字符 {offset + 1}）</p>
      <pre className="whitespace-pre-wrap break-all font-mono">{value.slice(0, offset)}<span className="underline decoration-2 underline-offset-4">{token}</span>{value.slice(offset + token.length)}</pre>
    </div> : !compact && check?.ok && <p className="text-xs text-secondary">通过 · 预热 {check.warmup_bars} 个交易日</p>}
  </div>
}
