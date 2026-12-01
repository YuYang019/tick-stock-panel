import { lazy } from 'react'
import { ChartNoAxesCombined } from 'lucide-react'
import type { FrontendExtension } from '@/extensions/types'
import { DatasetPanel, DatasetHistory } from './SyncPanel'

const Page = lazy(() => import('./Page'))
const FundResearch = lazy(() => import('./FundResearchPage'))
const extension: FrontendExtension = {
  id: 'official.observation-workbench',
  apiVersion: 1,
  slots: [{ id: 'observation-datasets', name: 'data.profile.cards', label: '观测数据', description: '市场数据覆盖、缺口及自动更新', component: DatasetPanel },
    { id: 'observation-history', name: 'data.sync-history', component: DatasetHistory }],
  routes: [{ id: 'observation-workbench', path: '/observation-workbench', component: Page },
    { id: 'fund-research', path: '/fund-research', component: FundResearch }],
  navigation: [{ id: 'observation-workbench', routeId: 'observation-workbench', label: '观测工作台', icon: ChartNoAxesCombined }],
}

export default extension
