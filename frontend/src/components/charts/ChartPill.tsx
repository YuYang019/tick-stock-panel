import type { AriaAttributes, Ref } from 'react'

export function ChartPill({
  active, label, activeClass, title, onClick, buttonRef, ariaProps,
}: {
  active: boolean
  label: string
  activeClass: string
  title?: string
  onClick: () => void
  buttonRef?: Ref<HTMLButtonElement>
  ariaProps?: AriaAttributes
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      {...(ariaProps ?? { 'aria-pressed': active })}
      className={`inline-flex h-5 items-center px-2 rounded text-[10px] leading-none font-mono cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
        active ? activeClass : 'bg-elevated text-muted hover:text-secondary'
      }`}
    >
      {label}
    </button>
  )
}

export function KlineInversionToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return <ChartPill
    active={active}
    label="倒置"
    activeClass="bg-accent/20 text-accent"
    title="倒置主图价格轴，低价在上。涨跌颜色和读数仍按实际行情显示。"
    onClick={onToggle}
  />
}
