const control = 'inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-btn px-2 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 md:h-8 md:min-h-0'

export const inputClass = 'min-h-9 max-w-full rounded-input border border-border bg-base px-2 text-sm text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent md:h-8 md:min-h-0'
export const buttonClass = `${control} border border-border bg-elevated hover:border-accent/50 aria-pressed:border-accent/50 aria-pressed:bg-accent/15 aria-pressed:text-accent`
export const ghostButton = `${control} text-muted hover:bg-elevated hover:text-accent`
export const primaryButton = `${control} border border-transparent bg-accent text-white enabled:hover:brightness-110`
export const segmented = 'inline-flex max-w-full rounded-btn border border-border bg-elevated/60 p-0.5'
export const segmentButton = `${control} text-secondary hover:text-foreground aria-pressed:bg-accent/15 aria-pressed:text-accent md:h-7`
export const iconButton = `${ghostButton} w-9 px-0 md:h-7 md:w-7`
export const pickerOverlay = 'fixed inset-0 z-[10001] flex items-center justify-center bg-black/50'
