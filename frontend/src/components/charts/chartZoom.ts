import type { IChartApi } from 'lightweight-charts'

/** 用连续的比例缩放 K 线。普通鼠标滚轮和横向平移留给图表库。 */
export function bindChartZoom(host: HTMLElement, chart: IChartApi, maxBars?: number) {
  const scale = chart.timeScale()
  let frame = 0
  let pending: { from: number; to: number } | null = null

  function zoom(event: Event, x: number, factor: number) {
    const range = pending ?? scale.getVisibleLogicalRange()
    // 自定义时间轴隐藏了原生时间轴，其宽度为 0，缩放锚点应以主绘图区为准。
    const width = chart.paneSize().width
    if (!range || width <= 0 || !Number.isFinite(factor)) return
    event.preventDefault()
    event.stopPropagation()
    const rect = host.getBoundingClientRect()
    const ratio = rect.width && host.clientWidth ? host.clientWidth / rect.width : 1
    const left = chart.priceScale('left', 0).width?.() ?? 0
    const anchor = Math.min(1, Math.max(0, ((x - rect.left) * ratio - left) / width))
    // 逻辑范围包含首尾两根。保持指针下的 K 线不动，缩放两侧的跨度。
    const count = range.to - range.from + 1
    // 两端固定时，图表库允许窄屏缩到完整历史。仅右侧留白的图表受最小柱距限制。
    const limit = maxBars ?? width / scale.options().minBarSpacing
    const next = Math.max(2, Math.min(limit, count * factor))
    const change = count - next
    if (!change) return
    pending = { from: range.from + change * anchor, to: range.to - change * (1 - anchor) }
    // setVisibleLogicalRange 在下一帧生效，同帧的其余手势要从新范围继续累加。
    scale.setVisibleLogicalRange(pending)
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => { pending = null })
  }

  function wheel(event: WheelEvent) {
    const { deltaX, deltaY, ctrlKey } = event
    if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || !deltaY || Math.abs(deltaX) >= Math.abs(deltaY)) return
    if (!ctrlKey && Math.abs(deltaY) >= 100) return
    // Chromium 捏合（Ctrl）累计约 60px、双指纵滑约 180px 时，从 60 根缩到约一年。
    // 限制单次事件的幅度，避免惯性滚动时跳变。
    const step = ctrlKey ? 0.0225 : 0.0072
    const limit = ctrlKey ? 0.225 : 0.144
    zoom(event, event.clientX, Math.exp(Math.max(-limit, Math.min(limit, deltaY * step))))
  }

  let pinch: { x: number; distance: number } | undefined
  function touch(event: TouchEvent) {
    if (event.touches.length !== 2) { pinch = undefined; return }
    const [a, b] = event.touches
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    if (!distance) return
    if (event.type === 'touchstart') pinch = { x: (a.clientX + b.clientX) / 2, distance }
    if (pinch && event.type === 'touchmove') {
      // 指距收窄一半时可见范围扩大约 3.5 倍，反向张开可等比例还原。
      zoom(event, pinch.x, (pinch.distance / distance) ** 1.8)
      pinch.distance = distance
    }
  }

  const listeners = new AbortController()
  const options = { capture: true, passive: false, signal: listeners.signal }
  host.addEventListener('wheel', wheel, options)
  host.addEventListener('touchstart', touch, options)
  host.addEventListener('touchmove', touch, options)
  host.addEventListener('touchend', touch, options)
  host.addEventListener('touchcancel', touch, options)
  return () => {
    listeners.abort()
    cancelAnimationFrame(frame)
  }
}
