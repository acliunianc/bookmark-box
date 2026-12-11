import { useMemo } from 'react'
import type { BookmarkSummary } from '../shared/messages'
import type { Tag } from '../shared/types'
import { cn } from '../ui/cn'
import { Favicon } from '../ui/Favicon'
import { IconSearch } from '../ui/icons'

interface BookmarkPickerProps {
  bookmarks: BookmarkSummary[]
  tags: Tag[]
  /** 当前选中的书签 id */
  selectedId: string | null
  onSelect: (id: string | null) => void
  query: string
  onQueryChange: (value: string) => void
  className?: string
}

/** 书签列表：按标题 / URL / 标签名筛选，点一下选中（再点一次取消） */
export function BookmarkPicker({
  bookmarks,
  tags,
  selectedId,
  onSelect,
  query,
  onQueryChange,
  className,
}: BookmarkPickerProps) {
  const tagById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return bookmarks
    return bookmarks.filter((bookmark) => {
      if (bookmark.title.toLowerCase().includes(keyword)) return true
      if (bookmark.url.toLowerCase().includes(keyword)) return true
      return bookmark.tagIds.some((id) => (tagById.get(id)?.name ?? id).toLowerCase().includes(keyword))
    })
  }, [bookmarks, query, tagById])

  return (
    <div className={cn('flex w-full min-h-0 flex-col gap-1.5', className)}>
      <div className="relative flex flex-none items-center">
        <IconSearch className="pointer-events-none absolute start-2.5 z-10 text-[var(--field-placeholder)]" />
        <input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索书签、网址或标签"
          aria-label="搜索书签"
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-full rounded-[var(--field-radius)] border border-[var(--border)] bg-[var(--field-background)] ps-8 pe-2 text-sm text-[var(--field-foreground)] outline-none placeholder:text-[var(--field-placeholder)]"
        />
      </div>

      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto rounded-[var(--field-radius)] border border-[var(--border)]">
        {filtered.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-[var(--muted)]">没有匹配的书签</p>
        ) : (
          filtered.map((bookmark) => {
            const isSelected = selectedId === bookmark.id
            const names = bookmark.tagIds
              .map((id) => tagById.get(id)?.name ?? id)
              .filter(Boolean)
            return (
              <button
                key={bookmark.id}
                type="button"
                onClick={() => onSelect(isSelected ? null : bookmark.id)}
                aria-pressed={isSelected}
                className={cn(
                  'flex w-full items-start gap-2 border-b border-[var(--separator)] px-2 py-1.5 text-start transition last:border-b-0',
                  isSelected ? 'bg-[var(--accent)]/15' : 'hover:bg-[var(--default)]',
                )}
              >
                <Favicon url={bookmark.url} size={16} className="mt-0.5 shrink-0 rounded" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{bookmark.title}</span>
                  <span className="truncate text-xs text-[var(--muted)]">
                    {bookmark.url.replace(/^https?:\/\//, '')}
                  </span>
                  {names.length > 0 ? (
                    <span className="mt-0.5 truncate text-xs text-[var(--muted)]">
                      {names.map((name) => `#${name}`).join(' ')}
                    </span>
                  ) : (
                    <span className="mt-0.5 text-xs text-[var(--field-placeholder)]">无标签</span>
                  )}
                </span>
              </button>
            )
          })
        )}
      </div>

      <p className="flex-none text-xs text-[var(--muted)]">
        {filtered.length} / {bookmarks.length} 条
        {selectedId ? ' · 已选中，保存时复制其标签' : ''}
      </p>
    </div>
  )
}
