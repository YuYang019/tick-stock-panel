import { Children, type ReactNode } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import type { ObservationPanel } from '@/lib/api'

export function reorderPanels<T extends { id: string }>(panels: T[], fromId: string, toId: string): T[] {
  if (fromId === toId) return panels
  const from = panels.findIndex(panel => panel.id === fromId)
  const to = panels.findIndex(panel => panel.id === toId)
  if (from < 0 || to < 0) return panels
  return arrayMove(panels, from, to)
}

export function PanelOrder({ panels, children, onReorder }: {
  panels: ObservationPanel[]
  children: ReactNode
  onReorder: (panels: ObservationPanel[]) => void
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const charts = Children.toArray(children)
  const label = (id: string | number) => panels.find(panel => panel.id === id)?.title || '观测图'
  function move(from: string, to: string) {
    const target = panels.find(panel => panel.id === to)
    const ordered = reorderPanels(panels, from, to)
    if (target && ordered !== panels) onReorder(ordered.map(panel => panel.id === from && panel.group !== target.group ? { ...panel, group: target.group } : panel))
  }
  return <DndContext sensors={sensors} collisionDetection={args => args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)}
    accessibility={{ screenReaderInstructions: { draggable: '空格键拿起图表，方向键移动，空格键放下，Escape 键取消。' }, announcements: {
      onDragStart: ({ active }) => `已拿起「${label(active.id)}」`,
      onDragOver: ({ over }) => over ? `移到「${label(over.id)}」的位置` : '当前位置不可放置',
      onDragEnd: ({ active, over }) => over && active.id !== over.id ? `「${label(active.id)}」已移动` : '图表顺序未变',
      onDragCancel: () => '已取消移动',
    } }}
    onDragEnd={({ active, over }) => {
      if (over) move(String(active.id), String(over.id))
    }}>
    <SortableContext items={panels} strategy={rectSortingStrategy}>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {panels.map((panel, index) => <div key={panel.id} className="contents">
          {panel.group && panel.group !== panels[index - 1]?.group && <h2 className="col-span-full pt-1 text-xs font-semibold text-muted">{panel.group}</h2>}
          <SortablePanel panel={panel} enabled={panels.length > 1} onStep={step => {
            const target = panels[index + step]
            if (target) move(panel.id, target.id)
          }}>{charts[index]}</SortablePanel>
        </div>)}
      </div>
    </SortableContext>
  </DndContext>
}

function SortablePanel({ panel, children, enabled, onStep }: { panel: ObservationPanel; children: ReactNode; enabled: boolean; onStep: (step: number) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: panel.id, disabled: !enabled })
  return <div id={`observation-${panel.id}`} ref={setNodeRef}
    className={`relative min-w-0 ${panel.size === 'main' ? 'col-span-full' : ''} ${isDragging ? 'z-20' : ''}`}
    style={{ transform: CSS.Translate.toString(transform), transition }}>
    {enabled && <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners}
      onKeyDown={event => {
        if (!event.altKey) { listeners?.onKeyDown?.(event); return }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          onStep(event.key === 'ArrowUp' ? -1 : 1)
        }
      }} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      className="absolute right-10 top-1.5 z-10 inline-flex size-7 touch-none cursor-grab items-center justify-center rounded-btn text-muted hover:bg-elevated hover:text-foreground active:cursor-grabbing"
      aria-label={`移动图表：${panel.title || '未命名图'}`} title="拖动以调整顺序"><GripVertical size={14} /></button>}
    {children}
  </div>
}
