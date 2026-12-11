import { useMemo, useState } from 'react'
import type { Tag } from '../shared/types'
import { cn } from '../ui/cn'
import { IconSearch } from '../ui/icons'

interface TagPaletteProps {
  tags: Tag[]
  selectedIds: string[]
  onToggle: (id: string) => void
  className?: string
}

/**
 * 标签模式：平铺渲染所有标签，点一下加入 / 取消。
 * 已选中的排在最前面并高亮，方便反复调整同一批标签。
 */
export function TagPalette({ tags, selectedIds, onToggle, className }: TagPaletteProps) {
  const [query, setQuery] = useState('')
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])

  const ordered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const matched = keyword ? tags.filter((tag) => tag.name.toLowerCase().includes(keyword)) : tags
    const picked: Tag[] = []
    const rest: Tag[] = []
    for (const tag of matched) (selected.has(tag.id) ? picked : rest).push(tag)
    return [...picked.sort((a, b) => b.useCount - a.useCount), ...rest.sort((a, b) => b.useCount - a.useCount)]
  }, [tags, query, selected])

  return (
    <div className={cn('flex min-h-0 flex-col gap-1.5', className)}>
      <div className="relative flex flex-none items-center">
        <IconSearch className="pointer-events-none absolute start-2.5 z-10 text-[var(--field-placeholder)]" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索标签"
          aria-label="搜索标签"
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-full rounded-[var(--field-radius)] border border-[var(--border)] bg-[var(--field-background)] ps-8 pe-2 text-sm text-[var(--field-foreground)] outline-none placeholder:text-[var(--field-placeholder)]"
        />
      </div>

      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto rounded-[var(--field-radius)] border border-[var(--border)] p-2">
        {ordered.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-[var(--muted)]">没有匹配的标签</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {ordered.map((tag) => {
              const active = selected.has(tag.id)
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => onToggle(tag.id)}
                  aria-pressed={active}
                  className={cn(
                    'flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition',
                    active
                      ? 'border-transparent bg-[var(--accent)]/20 font-medium text-[var(--foreground)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--default)]',
                  )}
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{tag.name}</span>
                  <span className="shrink-0 tabular-nums opacity-60">{tag.useCount}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <p className="flex-none text-xs text-[var(--muted)]">
        {selectedIds.length > 0 ? `已选 ${selectedIds.length} 个 · ` : ''}
        共 {tags.length} 个标签
      </p>
    </div>
  )
}
