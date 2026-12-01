import { useEffect, useId, useMemo, useState } from 'react'
import { hashKey, keepPreviousData, useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { ChartNoAxesCombined, ChevronDown, Plus, Redo2, RefreshCw, Sparkles, Undo2 } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { Modal } from '@/components/Modal'
import { PageHeader } from '@/components/PageHeader'
import { api, ApiError, type ObservationBoardLibrary, type ObservationCatalog, type ObservationSource, type ObservationView } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { storage } from '@/lib/storage'
import { AiChartDialog, appendAiPanel, type AiPanel } from './AiChartDialog'
import { AddObservation } from './AddObservation'
import { releaseChartGroup } from './Chart'
import { PanelEditor } from './PanelEditor'
import { PanelOrder } from './PanelOrder'
import { BoardConclusion } from './BoardConclusion'
import { PanelTable, PanelView } from './PanelView'
import { DEFAULT_VIEW, newId, panelCurves, previewRequest, RANGE_DAYS, readDraft } from './model'
import { SourcePicker } from './SourcePicker'
import { HEALTH, MARKET_OVERVIEW, PRESETS } from './presets'
import { ResearchDesk } from './ResearchDesk'
import { DataPacks } from './DataPacks'
import { useWorkbenchFreshness } from './SyncPanel'
import { SharedDefinitions } from './SharedDefinitions'
import { buttonClass, iconButton, inputClass, pickerOverlay, primaryButton, segmented, segmentButton } from './ui'

type Board = ObservationBoardLibrary['boards'][number]
type History = { previous: ObservationView[]; current: ObservationView; next: ObservationView[] }

export default function Page() {
  const library = useQuery({ queryKey: QK.observationBoards, queryFn: api.observationBoards })
  const catalog = useQuery({ queryKey: QK.observationCatalog, queryFn: api.observationCatalog, staleTime: 60_000 })
  if (library.isPending) return <p role="status" className="p-4 text-secondary">正在连接观测工作台…</p>
  if (library.data && library.data.schema_version !== 3) return <div className="space-y-3 p-4">
    <PageHeader title="观测工作台" />
    <p role="alert">当前工作台需要 v3 后端，连接的后端为 v{library.data.schema_version}。请在数据任务结束后同步前后端版本并重启服务。</p>
    <button className={buttonClass} disabled={library.isFetching} onClick={() => void library.refetch()}>重新检查版本</button>
  </div>
  if (catalog.isPending) return <p role="status" className="p-4 text-secondary">正在加载观测指标…</p>
  return <Workbench library={library} catalog={catalog} />
}

function Workbench({ library, catalog }: { library: UseQueryResult<ObservationBoardLibrary>; catalog: UseQueryResult<ObservationCatalog> }) {
  useWorkbenchFreshness()
  const group = useId()
  const queryClient = useQueryClient()
  const [draft] = useState(() => storage.observationDraft.get(null))
  const [history, setHistory] = useState<History>(() => ({ previous: [], next: [], current: draft ? readDraft(draft)
    : catalog.data?.metrics.some(metric => metric.id === 'breadth_median_return_20d') ? MARKET_OVERVIEW : HEALTH }))
  const view = history.current
  const [mode, setMode] = useState<'charts' | 'table'>('charts')
  const [tableId, setTableId] = useState('')
  const [hoverDay, setHoverDay] = useState<string | null>(null)
  const [lockedDay, lock] = useState('')
  const [explore, setExplore] = useState<{ id: string; panel: string } | null>(null)
  const [editor, setEditor] = useState<{ panelId: string } | { source: ObservationSource } | { generated: AiPanel } | null>(null)
  const [showAi, setShowAi] = useState(false)
  const [pickingSource, setPickingSource] = useState(false)
  const [addingObservation, setAddingObservation] = useState(false)
  const [savedBoard, setSavedBoard] = useState<Board | null>(() => draft?.saved?.view && typeof draft.saved.name === 'string' ? draft.saved : null)
  const [deletingBoard, setDeletingBoard] = useState<Board | null>(null)
  const [dialog, setDialog] = useState<'open' | 'save' | 'range' | null>(null)
  const [name, setName] = useState('')
  const [range, setRange] = useState({ start: '', end: '' })
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [confirmBackfill, setConfirmBackfill] = useState(false)

  useEffect(() => { storage.observationDraft.set({ version: 3, view, saved: savedBoard }) }, [view, savedBoard])
  useEffect(() => () => releaseChartGroup(group), [group])

  const request = useMemo(() => previewRequest(view), [view])
  const result = useQuery({ queryKey: QK.observationPreview(request), queryFn: async ({ signal }) => ({ request, data: await api.observationPreview(request, signal) }),
    enabled: request.series.length > 0, retry: false, staleTime: 30_000, placeholderData: keepPreviousData })
  const save = useMutation({ mutationFn: api.saveObservationBoards,
    onSuccess: value => queryClient.setQueryData(QK.observationBoards, value),
    onError: mutationError => { setError(mutationError.message); void library.refetch() } })
  const backfill = useMutation({ mutationFn: ({ start, end }: { start: string; end: string }) => api.regimeRecompute(start, end),
    onSuccess: async () => {
      await Promise.all([QK.observationPreviewPrefix, QK.regimeHistoryPrefix, QK.regimeIndexObservationPrefix,
        QK.regimeLatest, QK.regimeCoverage, ['regime-states'], ['regime-phases'], ['regime-mainline'],
      ].map(queryKey => queryClient.invalidateQueries({ queryKey })))
      setConfirmBackfill(false)
    } })

  function change(next: ObservationView) {
    setHistory(current => ({ previous: [...current.previous.slice(-29), current.current], current: next, next: [] }))
    setHoverDay(null)
    lock('')
    setNotice('')
  }

  function undo(redo: boolean) {
    setHistory(current => {
      const previous = current.previous.at(-1)
      const next = current.next[0]
      if (redo && next) return { previous: [...current.previous, current.current], current: next, next: current.next.slice(1) }
      if (!redo && previous) return { previous: current.previous.slice(0, -1), current: previous, next: [current.current, ...current.next] }
      return current
    })
    setHoverDay(null)
    setNotice('')
  }

  function openDialog(next: typeof dialog) {
    setName(savedBoard?.name ?? '我的观测')
    setRange({ start: view.start ?? '', end: view.end ?? '' })
    setError('')
    setDialog(next)
  }

  function loadBoard(board?: Board) {
    change(board?.view ?? DEFAULT_VIEW)
    setSavedBoard(board ?? null)
    setTableId('')
    setDialog(null)
  }

  function saveBoard(copy: boolean) {
    const current = library.data
    if (!current || !name.trim() || save.isPending) return
    const existing = current.boards.find(board => board.id === savedBoard?.id)
    if (!copy && savedBoard && JSON.stringify(existing) !== JSON.stringify(savedBoard)) {
      setError('此看板已在别处变更。请重新打开最新版本或另存。')
      return
    }
    const board = { id: (!copy && savedBoard?.id) || newId(), name: name.trim(), view }
    const boards = current.boards.some(item => item.id === board.id)
      ? current.boards.map(item => item.id === board.id ? board : item) : [...current.boards, board]
    if (boards.length > 24) { setError('已达到 24 张看板上限。'); return }
    setError('')
    save.mutate({ ...current, boards }, { onSuccess: value => {
      setSavedBoard(value.boards.find(item => item.id === board.id) ?? null)
      setNotice('看板已保存')
      setDialog(null)
    } })
  }

  function deleteBoard(board: Board) {
    const current = library.data
    if (!current || save.isPending) return
    const latest = current.boards.find(item => item.id === board.id)
    if (JSON.stringify(latest) !== JSON.stringify(board)) {
      setError('此看板已变更，请重新选择后再删除。')
      return
    }
    setError('')
    save.mutate({ ...current, boards: current.boards.filter(item => item.id !== board.id) }, {
      onSuccess: () => {
        if (savedBoard?.id === board.id) setSavedBoard(null)
        setDeletingBoard(null)
      },
    })
  }

  const viewKey = useMemo(() => hashKey([view]), [view])
  const presetName = Object.keys(PRESETS).find(key => hashKey([PRESETS[key]]) === viewKey)
  const dirty = savedBoard ? viewKey !== hashKey([savedBoard.view]) : !presetName
  const data = view.series.length ? result.data?.data : undefined
  const previousRequest = result.isPlaceholderData ? result.data?.request : undefined
  const displayedView = useMemo(() => previousRequest ? { ...view,
    series: view.series.map(curve => previousRequest.series.find(item => item.id === curve.id) ?? curve),
  } : view, [previousRequest, view])
  const confirmation = !result.isPlaceholderData ? data?.market_confirmation : undefined
  const tablePanel = view.panels.find(panel => panel.id === tableId) ?? view.panels[0]
  const needsRecompute = !result.isPlaceholderData && data?.series.some(item => item.needs_recompute)
  const firstDay = data?.dates[0]
  const lastDay = data?.dates.at(-1)
  const previewError = result.error instanceof ApiError && [404, 405].includes(result.error.status)
    ? '请确认前后端已同步更新，然后重试预览。' : result.error?.message
  const catalogState = { catalog: catalog.data, loading: catalog.isPending, failed: catalog.isError, onRetry: () => void catalog.refetch() }
  const canAddPanel = view.panels.length < 6 && view.series.length < 12
  const newPanel = (label: string, className = buttonClass) => <button className={className} disabled={!canAddPanel}
    title={canAddPanel ? undefined : '最多 6 张图、12 条曲线'} onClick={() => setPickingSource(true)}><Plus size={14} />{label}</button>
  const aiPanel = () => <button className={buttonClass} disabled={!canAddPanel}
    title={canAddPanel ? undefined : '最多 6 张图、12 条曲线'} onClick={() => setShowAi(true)}><Sparkles size={14} />AI 画图</button>

  const secondaryActions = <>
    <button className={iconButton} disabled={!history.previous.length} aria-label="撤销" title="撤销" onClick={() => undo(false)}><Undo2 size={15} /></button>
    <button className={iconButton} disabled={!history.next.length} aria-label="重做" title="重做" onClick={() => undo(true)}><Redo2 size={15} /></button>
    <button className={iconButton} disabled={!view.series.length || result.isFetching} aria-label="刷新预览" title="刷新预览" onClick={() => void result.refetch()}><RefreshCw size={14} /></button>
  </>
  const boardName = savedBoard?.name ?? presetName ?? '我的观测'
  const pickedDay = lockedDay && data?.dates.includes(lockedDay) ? lockedDay : ''
  const currentDay = confirmation?.date ?? lastDay ?? ''

  return <div className="min-w-0 pb-6 pt-12 text-sm md:pt-0">
    <PageHeader title="观测工作台" className="flex-wrap gap-x-4 gap-y-2 px-3 md:px-4"
      subtitle={<span className="tabular-nums">
        {confirmation ? `数据截至 ${confirmation.date.slice(5)} 盘后确认` : '观察市场指标与自选数据'}
        {mode === 'charts' && hoverDay && <span className="ml-2 font-mono text-accent">悬停 {hoverDay}</span>}
      </span>}
      right={<div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto md:justify-end">
        <button className={`${buttonClass} min-w-0 max-w-[55%] md:max-w-52`} aria-label="打开看板" title={boardName} onClick={() => openDialog('open')}>
          <span className="truncate">{boardName}</span>{dirty && <span className="shrink-0 text-accent">· 已修改</span>}<ChevronDown size={13} className="shrink-0 text-muted" />
        </button>
        <div className="order-last flex w-full flex-wrap items-center gap-2 md:order-none md:w-auto">
          <div className={segmented} role="group" aria-label="日期范围">
            {RANGE_DAYS.filter(days => days !== 500).map(days => <button className={`${segmentButton} font-mono tabular-nums`} key={days}
              aria-pressed={!view.start && !view.end && view.days === days} onClick={() => change({ ...view, days, start: undefined, end: undefined })}>{days}</button>)}
            <button className={segmentButton} aria-pressed={!!(view.start || view.end || view.days === 500)} onClick={() => openDialog('range')}>自定义</button>
          </div>
          <div className={segmented} role="group" aria-label="显示方式">
            <button className={segmentButton} aria-pressed={mode === 'charts'} onClick={() => setMode('charts')}>图表</button>
            <button className={segmentButton} aria-pressed={mode === 'table'} onClick={() => { setMode('table'); setHoverDay(null) }}>表格</button>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1 md:ml-0">
          <div className="hidden items-center md:flex">{secondaryActions}</div>
          <details className="relative md:hidden">
            <summary className={`${buttonClass} cursor-pointer`}>更多</summary>
            <div className="absolute right-0 top-full z-20 mt-1 flex w-max gap-1 rounded-card border border-border bg-surface p-1 shadow-lg">{secondaryActions}</div>
          </details>
          <button className={primaryButton} onClick={() => openDialog('save')}>保存</button>
          <button className={buttonClass} disabled={!canAddPanel} onClick={() => setAddingObservation(true)}><Plus size={14} />加观测</button>
          <details className="relative">
            <summary className={`${buttonClass} cursor-pointer`}>编辑工具</summary>
            <div className="absolute right-0 top-full z-30 mt-1 flex w-max flex-col gap-1 rounded-card border border-border bg-surface p-1 shadow-lg">
              {newPanel('新建图')}{aiPanel()}
            </div>
          </details>
        </div>
      </div>} />
    <div className="mt-3 space-y-3 px-3 md:px-4">
      <BoardConclusion view={view} data={result.isPlaceholderData || result.isError ? undefined : data} day={result.isPlaceholderData || result.isError ? '' : pickedDay || currentDay} />
      {pickedDay && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">回看 {pickedDay}<button type="button" className={buttonClass} onClick={() => { lock(''); setHoverDay(null) }}>返回最新</button></div>}
      <DataPacks metrics={catalog.data?.metrics ?? []} fields={new Set(view.series.flatMap(curve => Object.values(curve.inputs).filter(source => source.kind === 'market').map(source => source.field)))} />
      <ResearchDesk explore={explore} view={view} catalog={catalog.data} data={result.isPlaceholderData ? undefined : data} day={result.isPlaceholderData ? '' : pickedDay || currentDay} onDay={lock} onChange={change} />
      {notice && <p role="status" className="text-secondary">{notice}</p>}
      {result.isFetching && <p role="status" className="text-secondary">{result.isPlaceholderData ? '正在更新读数，图表暂时显示上次结果。' : '正在加载读数…'}</p>}
      {previewError && <p role="alert" className="text-danger">{previewError} <button className={buttonClass} onClick={() => void result.refetch()}>重试</button></p>}
      {needsRecompute && firstDay && lastDay && <div className="flex flex-wrap items-center gap-2 text-secondary">
        区间内有历史缺值 <button className={buttonClass} onClick={() => { backfill.reset(); setConfirmBackfill(true) }}>补算历史</button>
      </div>}
      {!view.panels.length ? <div className="rounded-card border border-border bg-surface pb-6 text-center">
        <EmptyState icon={ChartNoAxesCombined} title="从一个数据开始" hint="选择一个市场指标或证券，创建你的第一张观测图。" />
        <div className="flex flex-wrap justify-center gap-2">{newPanel('新建第一张图', primaryButton)}{aiPanel()}</div>
      </div> : mode === 'charts' ? <PanelOrder panels={view.panels} onReorder={panels => change({ ...view, panels })}>
        {view.panels.map(panel => <PanelView key={panel.id} panel={panel} curves={panelCurves(displayedView, panel)} data={data} catalog={catalog.data} group={group} hoverDay={pickedDay || hoverDay} currentDay={currentDay} onHover={setHoverDay} onLock={lock} onExplore={id => { if (hoverDay && !pickedDay) lock(hoverDay); setExplore({ id, panel: panel.id }) }} showDates
          pending={result.isPending && result.isFetching} stale={result.isPlaceholderData} onEdit={() => setEditor({ panelId: panel.id })} />)}
      </PanelOrder> : tablePanel && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-w-0 items-center gap-2 text-xs text-muted">选择图表 <select className={`${inputClass} min-w-0`} value={tablePanel.id} onChange={event => setTableId(event.target.value)}>
            {view.panels.map((panel, index) => <option key={panel.id} value={panel.id}>{panel.title || panelCurves(view, panel)[0]?.name || `图 ${index + 1}`}</option>)}
          </select></label>
          <button className={buttonClass} onClick={() => setEditor({ panelId: tablePanel.id })}>编辑此图</button>
        </div>
        <PanelTable curves={panelCurves(view, tablePanel)} data={result.isPlaceholderData ? undefined : data} />
      </>}
      <details className="rounded-card border border-border px-3 py-2 text-xs text-muted">
        <summary className="cursor-pointer">指标定义与研究资料</summary>
        <SharedDefinitions view={view} onChange={change} />
        <a className="mt-2 inline-flex text-accent hover:underline" href={`/fund-research?${new URLSearchParams({ as_of: pickedDay || view.end || currentDay })}`}>打开公募季报研究</a>
      </details>
    </div>
    {addingObservation && <AddObservation {...catalogState} view={view} onClose={() => setAddingObservation(false)} onAdd={(next, study) => {
      change(next); setMode('charts'); setAddingObservation(false); if (study) setExplore(study)
    }} />}
    {pickingSource && <SourcePicker {...catalogState} onClose={() => setPickingSource(false)} onSelect={source => {
      setPickingSource(false); setEditor({ source })
    }} />}
    {showAi && <AiChartDialog {...catalogState} view={view} onClose={() => setShowAi(false)} onAdd={generated => {
      change(appendAiPanel(view, generated)); setMode('charts'); setShowAi(false)
    }} onEdit={generated => { setEditor({ generated }); setShowAi(false) }} />}
    {editor && <PanelEditor {...catalogState} view={'generated' in editor ? appendAiPanel(view, editor.generated) : view}
      target={'generated' in editor ? { panelId: editor.generated.panel.id } : editor}
      boardData={'generated' in editor || result.isPlaceholderData ? undefined : data}
      onClose={() => setEditor(null)} onCommit={next => { change(next); setEditor(null) }} />}
    {confirmBackfill && firstDay && lastDay && <Modal ariaLabel="补算观测历史" onClose={() => { if (!backfill.isPending) setConfirmBackfill(false) }}>
      <div className="space-y-3 p-4"><h2 className="font-semibold">补算观测历史</h2>
        <p>使用已有日线补算 {firstDay} 至 {lastDay} 的市场环境历史。</p>
        {backfill.error && <p role="alert" className="text-danger">{backfill.error.message}</p>}
        <button className={buttonClass} disabled={backfill.isPending} onClick={() => backfill.mutate({ start: firstDay, end: lastDay })}>{backfill.isPending ? '正在补算…' : '确认补算'}</button>
        <button className={buttonClass} disabled={backfill.isPending} onClick={() => setConfirmBackfill(false)}>取消</button>
      </div>
    </Modal>}
    {dialog && <Modal active={!deletingBoard} closeOnBackdrop={!deletingBoard} ariaLabel={dialog === 'range' ? '自定义日期' : dialog === 'save' ? '保存看板' : '打开看板'}
      onClose={() => { if (!save.isPending) setDialog(null) }}>
      <div className="max-h-[85dvh] space-y-3 overflow-auto p-4">
        {dialog === 'range' ? <>
          <h2 className="font-semibold">自定义日期</h2>
          <label className="block">开始日期 <input type="date" className={inputClass} value={range.start} onChange={event => setRange({ ...range, start: event.target.value })} /></label>
          <label className="block">结束日期 <input type="date" className={inputClass} value={range.end} onChange={event => setRange({ ...range, end: event.target.value })} /></label>
          {range.start && range.end && range.start > range.end && <p role="alert" className="text-danger">开始日期不能晚于结束日期。</p>}
          <div className="flex flex-wrap gap-2">
            <button className={primaryButton} disabled={!!(range.start && range.end && range.start > range.end)} onClick={() => {
              change({ ...view, start: range.start || undefined, end: range.end || undefined }); setDialog(null)
            }}>应用日期</button>
            <button className={buttonClass} onClick={() => {
              change({ ...view, days: 500, start: undefined, end: undefined }); setDialog(null)
            }}>最近 500 个交易日</button>
          </div>
        </> : <>
          <h2 className="font-semibold">{dialog === 'save' ? '保存看板' : '打开看板'}</h2>
          {library.isPending && <p role="status">正在加载看板…</p>}
          {library.isError && <p role="alert" className="text-danger">看板列表加载失败 <button className={buttonClass} onClick={() => void library.refetch()}>重试</button></p>}
          {dialog === 'open' ? <>
            {Object.entries(PRESETS).map(([label, preset]) => {
              const unavailable = preset.series.some(curve => Object.values(curve.inputs).some(source => source.kind === 'market' && !catalog.data?.metrics.some(metric => metric.id === source.field)))
              return <button key={label} className={buttonClass} disabled={unavailable} title={unavailable ? '当前后端目录缺少模板使用的指标' : undefined}
                onClick={() => { change(preset); setSavedBoard(null); setDialog(null) }}>{label}</button>
            })}
            {library.data?.boards.map(board => <div key={board.id} className="flex gap-2">
              <button className={`${buttonClass} min-w-0 break-all`} disabled={save.isPending} onClick={() => loadBoard(board)}>{board.name}</button>
              <button className={`${buttonClass} ml-auto shrink-0`} disabled={save.isPending} aria-label={`删除看板：${board.name}`} onClick={() => { setError(''); setDeletingBoard(board) }}>删除</button>
            </div>)}
          </> : <>
            <label className="block">名称 <input className={inputClass} maxLength={60} value={name} onChange={event => setName(event.target.value)} /></label>
            <button className={primaryButton} disabled={!library.data || !name.trim() || save.isPending} onClick={() => saveBoard(false)}>{save.isPending ? '正在保存…' : '保存'}</button>
            {savedBoard && <button className={buttonClass} disabled={!library.data || !name.trim() || save.isPending} onClick={() => saveBoard(true)}>另存</button>}
          </>}
        </>}
        {error && !deletingBoard && <p role="alert" className="text-danger">{error}</p>}
        <button className={buttonClass} disabled={save.isPending} onClick={() => setDialog(null)}>关闭</button>
      </div>
    </Modal>}
    {deletingBoard && <Modal ariaLabel="删除看板" onClose={() => { if (!save.isPending) setDeletingBoard(null) }}
      overlayClassName={pickerOverlay}>
      <div className="space-y-3 p-4">
        <h2 className="font-semibold">删除看板</h2>
        <p className="break-words text-secondary">确定删除「{deletingBoard.name}」？已保存的看板无法恢复，当前草稿会保留。</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className={buttonClass} disabled={save.isPending} onClick={() => setDeletingBoard(null)}>取消</button>
          <button className={`${buttonClass} !border-danger/40 !text-danger`} disabled={save.isPending} onClick={() => deleteBoard(deletingBoard)}>
            {save.isPending ? '正在删除…' : '确认删除'}
          </button>
        </div>
      </div>
    </Modal>}
  </div>
}
