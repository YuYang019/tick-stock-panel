import { useMutation } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { api, type TradeReviewScope } from '@/lib/api'
import { action, button, caption, dialog, errorHint } from './presentation'

const labels: Record<string, string> = {
  SH: '沪市', SZ: '深市', HK: '港股', BJ: '北交所', closed: '已平仓', open: '仍持仓', unknown: '待核算',
  win: '盈利', loss: '亏损', flat: '打平',
}

export function ResearchSnapshot({ scope, account, close }: {
  scope: TradeReviewScope; account: string; close: () => void
}) {
  const fullAccount = !(scope.symbol || scope.market || scope.status || scope.outcome)
  const save = useMutation({ mutationFn: () => api.tradeReview.snapshot(scope), retry: false })
  return <Modal ariaLabel="研究快照" onClose={() => { if (!save.isPending) close() }} panelClassName={dialog + ' max-w-lg'}>
    <div className="space-y-4 text-sm">
      <h2 className="text-lg font-semibold">研究快照</h2>
      <p className="break-words">{account} · {scope.start || '最早记录'} 至 {scope.end || '最新记录'}
        {[scope.symbol, scope.market, scope.status, scope.outcome].map(item => item && ' · ' + (labels[item] ?? item))}</p>
      {save.data ? <>
        <p role="status">快照已保存。可在受信任的终端使用以下命令核对结果。</p>
        <code className="block select-all break-all rounded-btn bg-base p-3 text-xs">tsp ledger performance --snapshot-id {save.data.snapshot_id}</code>
        <code className="block select-all break-all rounded-btn bg-base p-3 text-xs">tsp ledger features --snapshot-id {save.data.snapshot_id} --limit 10</code>
        {fullAccount && <code className="block select-all break-all rounded-btn bg-base p-3 text-xs">tsp ledger equity --snapshot-id {save.data.snapshot_id}</code>}
        <code className="block select-all break-all rounded-btn bg-base p-3 text-xs">tsp ledger strategy-matches --snapshot-id {save.data.snapshot_id} --compact</code>
        <p className={caption}>使用同一个快照 ID 查询周期、行为与行情对齐。查询账户净值需 read:equity 权限。请妥善保管此 ID。</p>
      </> : <>
        <p className="leading-6 text-secondary">按当前筛选读取最新账本，保存绩效、交易特征、参考规则匹配、行为、脱敏周期、成交标记和行情对齐结果。{fullAccount ? '本次含每日现金、总资产与回撤。' : '当前按交易筛选，快照不含账户净值。'}快照保留在本机，不含逐笔成交价和数量。外部客户端按授权读取，账户净值需单独授予 read:equity。</p>
        {save.isError && <p className="text-danger" role="alert">创建失败。{errorHint(save.error)}</p>}
      </>}
      <div className="flex justify-end gap-2">
        <button className={button} onClick={close} disabled={save.isPending}>关闭</button>
        {!save.data && <button className={action} onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? '保存中…' : '创建快照'}</button>}
      </div>
    </div>
  </Modal>
}
