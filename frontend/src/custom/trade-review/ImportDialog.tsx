import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { ApiError, api, type TradeReviewAccount, type TradeReviewImport } from '@/lib/api'
import { action, button, caption, coverage, dialog, errorHint, field, Warnings } from './presentation'

const review = api.tradeReview
const MAX_FILES = 100
const NEW_SOURCE = 'new'

type FileState =
  | { kind: 'detecting' }
  | { kind: 'source'; accountId: string; format?: string; missingDates?: boolean }
  | { kind: 'working'; accountId: string; label: string }
  | { kind: 'ready'; accountId: string; preview: TradeReviewImport; confirmed: number[] }
  | { kind: 'done'; accountId: string; result: TradeReviewImport }
  | { kind: 'failed'; accountId: string; message: string }

type FileRow = { id: number; file: File; state: FileState }
export type ImportReceipt = { filename: string; result: TradeReviewImport }

function failure(error: unknown) {
  return error instanceof ApiError && [409, 413, 422].includes(error.status) ? error.message : errorHint(error)
}

export function ImportDialog({ accounts, onClose, onNewSource, choosingSource, onResults }: {
  accounts: TradeReviewAccount[]
  onClose: () => void
  onNewSource: (assign: (account: TradeReviewAccount) => void) => void
  choosingSource: boolean
  onResults: (receipts: ImportReceipt[]) => void
}) {
  const [rows, setRows] = useState<FileRow[]>([])
  const [busy, setBusy] = useState(false)
  const [fileLimit, setFileLimit] = useState(false)
  const pending = useRef(false)
  const nextId = useRef(0)
  const ready = rows.flatMap(row => row.state.kind === 'ready' && (row.state.preview.new_count || row.state.confirmed.length)
    ? [{ ...row, state: row.state }] : [])

  function update(id: number, state: FileState) {
    setRows(old => old.map(row => row.id === id ? { ...row, state } : row))
  }
  async function run(work: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { await work() } finally { pending.current = false; setBusy(false) }
  }
  async function detect(row: FileRow) {
    update(row.id, { kind: 'detecting' })
    try {
      const result = await review.detectImport(row.file)
      if (result.account_id && result.preview) {
        update(row.id, { kind: 'ready', accountId: result.account_id, preview: result.preview, confirmed: [] })
      } else {
        update(row.id, { kind: 'source', accountId: '', format: result.format_label, missingDates: result.has_unverified_trade_dates })
      }
    } catch (error) {
      update(row.id, { kind: 'failed', accountId: '', message: `识别失败。${failure(error)}` })
    }
  }
  function add(files: FileList) {
    if (pending.current || !files.length) return
    if (rows.length + files.length > MAX_FILES) { setFileLimit(true); return }
    setFileLimit(false)
    const added = Array.from(files, (file): FileRow => ({ id: ++nextId.current, file, state: { kind: 'detecting' } }))
    setRows(old => [...old, ...added])
    void run(async () => { for (const row of added) await detect(row) })
  }
  function preview(row: FileRow, accountId: string) {
    if (!accountId) { update(row.id, { kind: 'source', accountId: '' }); return }
    void run(async () => {
      update(row.id, { kind: 'working', accountId, label: '正在预览…' })
      try {
        const result = await review.import('preview', accountId, row.file)
        update(row.id, { kind: 'ready', accountId, preview: result, confirmed: [] })
      } catch (error) {
        update(row.id, { kind: 'failed', accountId, message: `预览失败。${failure(error)}` })
      }
    })
  }
  function commit() {
    void run(async () => {
      const receipts: ImportReceipt[] = []
      for (const { id, file, state } of ready) {
        const { accountId, preview, confirmed } = state
        update(id, { kind: 'working', accountId, label: '正在导入…' })
        try {
          const result = await review.import('commit', accountId, file, preview.preview_token
            ? { token: preview.preview_token, lines: confirmed } : undefined)
          update(id, { kind: 'done', accountId, result })
          receipts.push({ filename: file.name, result })
        } catch (error) {
          update(id, { kind: 'failed', accountId, message: `导入未确认成功。请重新预览后重试。${failure(error)}` })
        }
      }
      if (receipts.length) {
        onResults(receipts)
      }
    })
  }

  return <Modal active={!choosingSource} ariaLabel="导入交割单" onClose={() => { if (!pending.current) onClose() }} panelClassName={`${dialog} max-w-3xl`}>
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold">导入交割单</h2>
        <p className={caption}>可一次选择多份。先逐份确认来源，预览后再导入同一个账本。</p>
      </header>
      <label className="flex flex-col gap-2 rounded-card border border-dashed border-border bg-base p-3 text-sm"
        onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = busy ? 'none' : 'copy' }}
        onDrop={event => { event.preventDefault(); add(event.dataTransfer.files) }}>
        <span className="flex items-center gap-2 font-medium"><Upload className="h-4 w-4" aria-hidden />选择或拖入交割单</span>
        <input type="file" multiple disabled={busy} className="w-full min-w-0 text-xs file:mr-2 file:rounded-btn file:border-0 file:bg-elevated file:px-2 file:py-1 file:text-foreground" onChange={event => {
          if (event.currentTarget.files) add(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      </label>
      {fileLimit && <p role="alert" className="text-sm text-warning">一次最多处理 {MAX_FILES} 份，请分次选择。</p>}
      <ul className="space-y-2">
        {rows.map(row => {
          const { id, file, state } = row
          const accountId = 'accountId' in state ? state.accountId : ''
          const account = accounts.find(item => item.id === accountId)
          const result = state.kind === 'done' ? state.result : state.kind === 'ready' ? state.preview : null
          const format = result?.format_label ?? (state.kind === 'source' ? state.format : undefined)
          const missingDates = result?.has_unverified_trade_dates ?? (state.kind === 'source' ? state.missingDates : undefined)
          return <li key={id} className="space-y-2 rounded-card border border-border p-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 break-all text-sm font-medium">{file.name}</h3>
              {state.kind !== 'done' && <button type="button" className={`${button} shrink-0`} aria-label={`移除 ${file.name}`} disabled={busy} onClick={() => setRows(old => old.filter(item => item.id !== id))}>移除</button>}
            </div>
            {state.kind === 'detecting' && <p role="status" className={caption}>正在识别文件…</p>}
            {state.kind === 'working' && <p role="status" className={caption}>{account?.name} · {state.label}</p>}
            {state.kind !== 'done' && state.kind !== 'detecting' && state.kind !== 'working' && <label className={caption}>导入来源 · {file.name}
              <select className={field} value={accountId} disabled={busy} onChange={event => {
                const source = event.target.value
                if (source === NEW_SOURCE) onNewSource(saved => preview(row, saved.id))
                else preview(row, source)
              }}>
                <option value="">选择来源</option>
                {accounts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                <option value={NEW_SOURCE}>新增来源…</option>
              </select>
            </label>}
            {state.kind === 'source' && <p className={caption}>没有可核实的既有归属，请选择或新增来源。</p>}
            {format && <p className={caption}>{format}{missingDates ? ' · 含仅交收日记录，按交收日代理对齐行情' : ' · 买卖记录含明确成交日'}</p>}
            {state.kind === 'failed' && <>
              <p role="alert" className="break-words text-sm text-danger">{state.message}</p>
              <button className={button} disabled={busy} onClick={() => accountId ? preview(row, accountId) : void run(() => detect(row))}>重新预览</button>
            </>}
            {result && <>
              <p className={caption}>{state.kind === 'done' ? `${account?.name ?? '未知来源'} · 导入结果` : '导入预览'} · {coverage(result.start, result.end)}</p>
              <p className="text-sm tabular-nums">新增 {result.new_count} · 重复 {result.duplicate_count} · 异常或待核对 {result.uncertain_count}</p>
              <Warnings warnings={result.warnings} />
              {!!result.uncertain_lines?.length && <details className={caption}>
                <summary>查看未入账行号</summary>
                <p className="break-words">{result.uncertain_lines.join('、')}</p>
                {state.kind === 'ready' && !!result.confirmable_lines?.length && result.preview_token && <fieldset disabled={busy} className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                  <legend>只勾选核实为新增的行</legend>
                  {result.confirmable_lines.map(line => <label key={line} className="flex items-center gap-2">
                    <input type="checkbox" checked={state.confirmed.includes(line)} onChange={event => update(id, { ...state,
                      confirmed: event.target.checked ? [...state.confirmed, line] : state.confirmed.filter(item => item !== line),
                    })} />确认第 {line} 行为新增
                  </label>)}
                </fieldset>}
              </details>}
              {state.kind === 'ready' && !result.new_count && !state.confirmed.length && <p className={caption}>没有可自动新增的记录。</p>}
              {state.kind === 'done' && !!result.confirmable_lines?.length && <button className={button} disabled={busy} onClick={() => preview(row, accountId)}>重新预览待确认行</button>}
            </>}
          </li>
        })}
      </ul>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={busy} onClick={onClose}>{rows.some(row => row.state.kind === 'done') ? '返回账本' : '关闭'}</button>
          <button className={action} disabled={busy || !ready.length} onClick={commit}>确认导入{ready.length > 0 && ` ${ready.length} 份`}</button>
        </div>
      </footer>
    </div>
  </Modal>
}
