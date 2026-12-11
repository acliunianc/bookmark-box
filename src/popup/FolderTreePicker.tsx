import { useEffect, useMemo, useState } from 'react'
import type { BrowserFolder, BrowserFolderMode } from '../shared/types'
import { cn } from '../ui/cn'
import { IconChevron, IconFolder, IconSearch } from '../ui/icons'

interface FolderTreePickerProps {
  folders: BrowserFolder[]
  /** 自动模式实际会落到的顶层文件夹 */
  auto: { id: string; path: string } | null
  mode: BrowserFolderMode
  folderId: string
  onChange: (next: { mode: BrowserFolderMode; folderId: string }) => void
  /** 当前页已经所在的文件夹（仅用于提示） */
  currentPath?: string | null
  isDisabled?: boolean
  className?: string
}

/** 去掉路径末尾的文件夹名，剩下的父级用空格隔开 */
function parentLabel(path: string) {
  const parts = path.split('/').filter(Boolean)
  return parts.length > 1 ? parts.slice(0, -1).join(' / ') : undefined
}

/**
 * 目录树选择：直接渲染本机浏览器书签的文件夹树，点一下就把落点设到该文件夹。
 * 顶部「自动 · 最顶层」用于交还给浏览器默认位置；搜索框可按名称或完整路径筛选（结果平铺）。
 */
export function FolderTreePicker({
  folders,
  auto,
  mode,
  folderId,
  onChange,
  currentPath,
  isDisabled,
  className,
}: FolderTreePickerProps) {
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const selectedId = mode === 'manual' ? folderId : ''

  const rows = useMemo(
    () =>
      folders.map((folder, index) => ({
        folder,
        hasChildren: folders[index + 1]?.depth === folder.depth + 1,
      })),
    [folders],
  )

  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  /* 打开时展开顶层，避免一屏只有几个入口 */
  useEffect(() => {
    setExpanded(new Set(folders.filter((folder) => folder.depth === 0).map((folder) => folder.id)))
  }, [folders])

  /* 选中的文件夹始终可见：把它所有的祖先都展开 */
  useEffect(() => {
    if (!folderId) return
    const target = folders.find((folder) => folder.id === folderId)
    if (!target) return
    setExpanded((prev) => {
      const next = new Set(prev)
      for (const folder of folders) {
        if (folder.path !== target.path && target.path.startsWith(`${folder.path}/`)) {
          next.add(folder.id)
        }
      }
      return next
    })
  }, [folderId, folders])

  const visibleRows = useMemo(() => {
    if (keyword) {
      return rows.filter(({ folder }) => folder.path.toLowerCase().includes(keyword))
    }
    const out: typeof rows = []
    /* 折叠时跳过所有后代：pre-order 里后代深度一定更大 */
    let skipDepth = Number.POSITIVE_INFINITY
    for (const row of rows) {
      if (row.folder.depth > skipDepth) continue
      skipDepth = Number.POSITIVE_INFINITY
      out.push(row)
      if (row.hasChildren && !expanded.has(row.folder.id)) skipDepth = row.folder.depth
    }
    return out
  }, [rows, expanded, keyword])

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const pick = (next: { mode: BrowserFolderMode; folderId: string }) => {
    if (isDisabled) return
    onChange(next)
  }

  return (
    <div className={cn('flex w-full min-h-0 flex-col gap-1.5', className)}>
      <div className="relative flex flex-none items-center">
        <IconSearch className="pointer-events-none absolute start-2.5 z-10 text-[var(--field-placeholder)]" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索文件夹"
          aria-label="搜索文件夹"
          autoComplete="off"
          spellCheck={false}
          disabled={isDisabled}
          className="h-8 w-full rounded-[var(--field-radius)] border border-[var(--border)] bg-[var(--field-background)] ps-8 pe-2 text-sm text-[var(--field-foreground)] outline-none placeholder:text-[var(--field-placeholder)] disabled:opacity-60"
        />
      </div>

      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto rounded-[var(--field-radius)] border border-[var(--border)] py-1">
        {!keyword ? (
          <button
            type="button"
            disabled={isDisabled}
            onClick={() => pick({ mode: 'auto', folderId: '' })}
            className={cn(
              'flex w-full items-center gap-1.5 rounded px-2 py-1 text-start text-sm transition',
              selectedId === ''
                ? 'bg-[var(--accent)]/20 text-[var(--foreground)]'
                : 'hover:bg-[var(--default)]',
            )}
          >
            <IconFolder width={14} height={14} className="shrink-0 text-[var(--warning)]" />
            <span className="truncate">自动 · 最顶层</span>
            {auto ? (
              <span className="ms-auto shrink-0 truncate text-xs text-[var(--muted)]">
                {auto.path}
              </span>
            ) : null}
          </button>
        ) : null}

        {visibleRows.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-[var(--muted)]">没有匹配的文件夹</p>
        ) : null}

        {visibleRows.map(({ folder, hasChildren }) => {
          const isSelected = selectedId === folder.id
          return (
            <div
              key={folder.id}
              className={cn(
                'flex items-center gap-1 rounded pe-1 transition',
                isSelected ? 'bg-[var(--accent)]/20' : 'hover:bg-[var(--default)]',
              )}
              style={{ paddingInlineStart: keyword ? 4 : folder.depth * 12 + 4 }}
            >
              {!keyword ? (
                <button
                  type="button"
                  aria-label={expanded.has(folder.id) ? '折叠' : '展开'}
                  disabled={!hasChildren}
                  onClick={() => toggle(folder.id)}
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded text-[var(--muted)]',
                    !hasChildren && 'invisible',
                  )}
                >
                  <IconChevron
                    width={11}
                    height={11}
                    className={cn('transition', expanded.has(folder.id) && 'rotate-90')}
                  />
                </button>
              ) : null}
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => pick({ mode: 'manual', folderId: folder.id })}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-start text-sm"
                title={folder.path}
              >
                <IconFolder width={14} height={14} className="shrink-0 text-[var(--warning)]" />
                <span className="truncate">{folder.name}</span>
                {keyword ? (
                  <span className="ms-1 truncate text-xs text-[var(--muted)]">
                    {parentLabel(folder.path)}
                  </span>
                ) : null}
              </button>
              {isSelected ? (
                <span className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
              ) : null}
            </div>
          )
        })}
      </div>

      <p className="truncate text-xs text-[var(--muted)]" title={selectedId ? undefined : currentPath ?? undefined}>
        {selectedId
          ? `放入「${(folders.find((folder) => folder.id === selectedId)?.path ?? '').replaceAll('/', ' / ')}」`
          : currentPath
            ? `当前页在「${currentPath.replaceAll('/', ' / ')}」`
            : '放入浏览器书签最顶层'}
      </p>
    </div>
  )
}
