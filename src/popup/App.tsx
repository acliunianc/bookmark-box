import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Checkbox, Input, Spinner, TextField } from '@heroui/react'
import { send, type BookmarkSummary, type PageContext } from '../shared/messages'
import { folderTagPlan } from '../core/parseTree'
import type { BrowserFolderMode } from '../shared/types'
import { isSpecialPage } from '../core/normalizeUrl'
import { relativeTime } from '../shared/utils'
import { cn } from '../ui/cn'
import { Favicon } from '../ui/Favicon'
import { useBrowserFolders } from '../ui/BrowserFolderSelect'
import { TagChip } from '../ui/TagChip'
import { IconBolt, IconCheck, IconFolder, IconTag, IconTrash } from '../ui/icons'
import { useToast } from '../ui/toast'
import { BookmarkPicker } from './BookmarkPicker'
import { FolderTreePicker } from './FolderTreePicker'
import { TagPalette } from './TagPalette'

interface LoadedState {
  url: string
  title: string
  tagIds: string[]
  context: PageContext
}

/** 浏览器书签落点（自动 / 手动指定文件夹） */
interface Placement {
  mode: BrowserFolderMode
  folderId: string
}

/**
 * 三种主体面板：
 * - folder：直接选目录（默认）
 * - tag：平铺所有标签，点选切换
 * - bookmark：在书签列表里挑一条，复制它的标签
 */
type PickMode = 'folder' | 'tag' | 'bookmark'

export function PopupApp() {
  const toast = useToast()
  const [state, setState] = useState<LoadedState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /* 是否同步写入本机浏览器书签（默认取设置，设置里默认开启） */
  const [syncToBrowser, setSyncToBrowser] = useState(true)
  /* 浏览器书签落点：默认「自动（最顶层）」 */
  const [placement, setPlacement] = useState<Placement>({ mode: 'auto', folderId: '' })
  const [summaries, setSummaries] = useState<BookmarkSummary[]>([])
  const [pickMode, setPickMode] = useState<PickMode>('folder')
  const [copySourceId, setCopySourceId] = useState<string | null>(null)
  const [bookmarkQuery, setBookmarkQuery] = useState('')
  /* 书签模式：放到所选书签的同级文件夹 */
  const [placeBesideSelected, setPlaceBesideSelected] = useState(true)
  const [siblingFolder, setSiblingFolder] = useState<{ id: string; path: string } | null>(null)
  const [siblingLoading, setSiblingLoading] = useState(false)
  /* 目录模式：按文件夹结构打标签，默认勾选 */
  const [applyFolderTags, setApplyFolderTags] = useState(true)
  /* 勾选文件夹标签时加上的 id，取消勾选或换文件夹时只撤掉这一批 */
  const appliedFolderTags = useRef<string[]>([])
  /* 设置里的默认落点，清除书签等场景下还原到它 */
  const defaultPlacement = useRef<Placement>({ mode: 'auto', folderId: '' })

  /* 落点回到设置里的默认值（不动「同级」的勾选状态） */
  const resetPlacement = () => setPlacement(defaultPlacement.current)

  /* 1. 打开时并行解析当前标签页并拉取上下文 */
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
        const url = tab?.url ?? ''
        const title = tab?.title ?? url
        if (!url) throw new Error('未取到当前页地址')
        const [context, listed] = await Promise.all([
          send('page/context', { url, title }),
          send('bookmark/summaries', {}).catch(() => ({ bookmarks: [] as BookmarkSummary[] })),
        ])
        if (cancelled) return
        setSummaries(listed.bookmarks ?? [])
        setState({
          url,
          title: context.bookmark?.title ?? title,
          tagIds: context.bookmark?.tagIds ?? [],
          context,
        })
        setSyncToBrowser(context.settings.syncToBrowser)
        const initialPlacement = {
          mode: context.settings.browserFolderMode,
          folderId: context.settings.browserFolderId,
        }
        defaultPlacement.current = initialPlacement
        setPlacement(initialPlacement)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const tags = state?.context.tags ?? []
  const tagById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags])
  /* 需要选择浏览器书签落点时，懒加载本机书签文件夹 */
  const browserFolders = useBrowserFolders(syncToBrowser || pickMode === 'folder')
  const copySource = useMemo(
    () => (copySourceId ? summaries.find((item) => item.id === copySourceId) ?? null : null),
    [copySourceId, summaries],
  )

  /* 选中书签后解析它在本机书签里的所在文件夹，供「同级」落点使用 */
  useEffect(() => {
    if (!copySource) {
      setSiblingFolder(null)
      setSiblingLoading(false)
      return undefined
    }
    let cancelled = false
    setSiblingFolder(null)
    setSiblingLoading(true)
    void send('browser/siblingFolder', {
      url: copySource.url,
      browserBookmarkId: copySource.browserBookmarkId,
    })
      .then((result) => {
        if (cancelled) return
        setSiblingFolder(result.folder)
        /* 换了书签却定位不到所在文件夹时，落点退回默认，避免沿用上一条书签的文件夹 */
        if (!result.folder && placeBesideSelected) resetPlacement()
      })
      .catch(() => {
        if (!cancelled) setSiblingFolder(null)
      })
      .finally(() => {
        if (!cancelled) setSiblingLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [copySource])

  /* 勾选了「同级」：选中书签解析出文件夹后，把落点切到该文件夹 */
  useEffect(() => {
    if (!placeBesideSelected || !siblingFolder) return
    setPlacement({ mode: 'manual', folderId: siblingFolder.id })
  }, [placeBesideSelected, siblingFolder])

  /* 关掉同步后，同级选项随之失效 */
  useEffect(() => {
    if (syncToBrowser) return
    setPlaceBesideSelected(false)
    resetPlacement()
  }, [syncToBrowser])

  /* 优先用当前页已经在的文件夹；没有时用这次选择的放置位置 */
  const folderPath = useMemo(() => {
    const located = state?.context.folderPath || null
    if (located) return located
    if (!syncToBrowser) return null
    if (placement.mode === 'manual') {
      return (
        browserFolders.folders.find((folder) => folder.id === placement.folderId)?.path ??
        (siblingFolder?.id === placement.folderId ? siblingFolder.path : null)
      )
    }
    return browserFolders.auto?.path ?? null
  }, [
    browserFolders.auto,
    browserFolders.folders,
    placement.folderId,
    placement.mode,
    siblingFolder,
    state,
    syncToBrowser,
  ])

  const folderPlan = useMemo(
    () =>
      folderPath
        ? folderTagPlan(folderPath, state?.context.folderModes ?? {}, state?.context.folderAutoTag !== false)
        : [],
    [folderPath, state],
  )

  /* 按文件夹打标签：目录模式与书签模式都保留，路径变了就替换成新路径对应的标签 */
  useEffect(() => {
    if (!applyFolderTags) return undefined
    if (!folderPath) {
      const remove = new Set(appliedFolderTags.current)
      appliedFolderTags.current = []
      setState((prev) =>
        prev ? { ...prev, tagIds: prev.tagIds.filter((id) => !remove.has(id)) } : prev,
      )
      return undefined
    }
    let cancelled = false
    const previous = appliedFolderTags.current
    void send('tag/fromFolder', { path: folderPath })
      .then((result) => {
        if (cancelled) return
        appliedFolderTags.current = result.tagIds
        const remove = new Set(previous)
        setState((prev) => {
          if (!prev) return prev
          const kept = prev.tagIds.filter((id) => !remove.has(id))
          return {
            ...prev,
            tagIds: [...new Set([...kept, ...result.tagIds])],
            context: { ...prev.context, tags: result.tags },
          }
        })
      })
      .catch((err: unknown) => {
        if (!cancelled) toast.danger(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [applyFolderTags, folderPath, toast])

  if (error) {
    return (
      <main className="flex h-[560px] w-[460px] flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-[var(--danger)]">{error}</p>
        <Button size="sm" variant="secondary" onPress={() => window.location.reload()}>
          重试
        </Button>
      </main>
    )
  }

  if (!state) {
    return (
      <main className="flex h-[560px] w-[460px] items-center justify-center">
        <Spinner />
      </main>
    )
  }

  const bookmark = state.context.bookmark
  const special = isSpecialPage(state.url)

  const setTagIds = (ids: string[]) => {
    setState((prev) => (prev ? { ...prev, tagIds: ids } : prev))
  }

  const toggleTag = (id: string) => {
    setTagIds(
      state.tagIds.includes(id) ? state.tagIds.filter((item) => item !== id) : [...state.tagIds, id],
    )
  }

  const save = async (supermode = false) => {
    setSaving(true)
    try {
      const result = await send('bookmark/save', {
        url: state.url,
        title: state.title,
        tagIds: supermode ? state.context.lastTagIds : state.tagIds,
        syncToBrowser,
        browserFolderMode: placement.mode,
        browserFolderId: placement.folderId,
      })
      if (result.browserSyncError) {
        toast.danger(`已保存到 BookmarkBox，但同步浏览器书签失败：${result.browserSyncError}`)
        setSaving(false)
        return
      }
      const synced = !!result.browserSync
      toast.success(
        result.created
          ? synced
            ? '已收藏并同步到浏览器书签'
            : '已收藏'
          : synced
            ? '已更新收藏并同步到浏览器书签'
            : '已更新收藏',
      )
      setTimeout(() => window.close(), 260)
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!bookmark) return
    await send('bookmark/delete', { ids: [bookmark.id] })
    toast.success('已移入回收站')
    setTimeout(() => window.close(), 260)
  }

  const openManage = () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL('manage.html') })
    window.close()
  }

  const toggleFolderTags = (checked: boolean) => {
    if (checked) {
      setApplyFolderTags(true)
      return
    }
    const removeIds = new Set(appliedFolderTags.current)
    appliedFolderTags.current = []
    setApplyFolderTags(false)
    setTagIds(state.tagIds.filter((id) => !removeIds.has(id)))
  }

  /* 选中书签：复制标签；关掉「同级」时不改落点 */
  const selectBookmark = (id: string | null) => {
    if (!id) {
      setCopySourceId(null)
      setSiblingFolder(null)
      if (placeBesideSelected) resetPlacement()
      return
    }
    setCopySourceId(id)
    const source = summaries.find((item) => item.id === id)
    if (!source) return
    if (source.tagIds.length === 0) {
      toast.danger('这条书签还没有标签')
      return
    }
    setTagIds([...new Set([...state.tagIds, ...source.tagIds])])
  }

  const switchPickMode = (next: PickMode) => {
    if (next === pickMode) return
    setPickMode(next)
    if (next !== 'bookmark') {
      /* 离开书签模式：落点交回用户手选，不再跟着书签走 */
      if (placeBesideSelected) resetPlacement()
    }
  }

  const folderHint = !folderPath
    ? '没有可套用的文件夹'
    : folderPlan.length === 0
      ? `「${folderPath.replaceAll('/', ' / ')}」按当前配置不会生成标签`
      : `${state.context.folderPath ? '当前页在' : '按放置位置'}「${folderPath.replaceAll('/', ' / ')}」，将加上 ${folderPlan.map((entry) => entry.name).join('、')}`

  return (
    <main className="flex h-[600px] w-[460px] flex-col gap-1.5 p-2.5">
      {/* 标题 / URL + 模式切换（同一行） */}
      <header className="flex flex-none items-center gap-2">
        <Favicon url={state.url} size={24} className="shrink-0 rounded-md" />
        <div className="min-w-0 flex-1" title={state.url}>
          <TextField
            aria-label="书签标题"
            className="w-full"
            fullWidth
            value={state.title}
            onChange={(value) => setState((prev) => (prev ? { ...prev, title: value } : prev))}
          >
            <Input className="h-8" placeholder="书签标题" />
          </TextField>
        </div>

        {/* 模式切换：放在标题行右侧，省下一整行高度 */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-[var(--field-radius)] border border-[var(--border)] p-0.5">
          {(
            [
              { key: 'folder', label: '目录', icon: IconFolder },
              { key: 'tag', label: '标签', icon: IconTag },
              { key: 'bookmark', label: '书签', icon: IconCheck },
            ] as const
          ).map((tab) => {
            const TabIcon = tab.icon
            const active = pickMode === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => switchPickMode(tab.key)}
                aria-pressed={active}
                title={`${tab.label}模式`}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-[calc(var(--field-radius)-2px)] px-1.5 py-1 text-xs transition',
                  active
                    ? 'bg-[var(--accent)]/20 text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:bg-[var(--default)]',
                )}
              >
                <TabIcon width={12} height={12} />
                {tab.label}
              </button>
            )
          })}
        </div>
      </header>

      {special ? (
        <p className="flex-none rounded-md bg-[var(--warning)]/15 px-2 py-1 text-xs text-[var(--warning)]">
          该页面可能限制访问，收藏后可能无法正常打开
        </p>
      ) : null}

      {/* 已选标签：三种模式都显示，独占一行（不带搜索框） */}
      <div className="flex h-9 flex-none items-center gap-1.5">
        <div className="scrollbar-none flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-x-auto rounded-[var(--field-radius)] border border-dashed border-[var(--border)] px-2">
          {state.tagIds.length === 0 ? (
            <span className="whitespace-nowrap text-xs text-[var(--field-placeholder)]">
              未选择标签
            </span>
          ) : (
            state.tagIds.map((id) => {
              const tag = tagById.get(id)
              return (
                <TagChip
                  key={id}
                  className="shrink-0"
                  name={tag?.name ?? id}
                  color={tag?.color}
                  active
                  onRemove={() => toggleTag(id)}
                />
              )
            })
          )}
        </div>
      </div>

      {/* 选项：目录模式才需要「按文件夹打标签」，书签模式才有「更新文件夹」 */}
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--field-radius)] border border-[var(--border)] px-2 py-1">
        <Checkbox
          aria-label="同步加入到浏览器书签"
          isSelected={syncToBrowser}
          onChange={setSyncToBrowser}
        >
          <Checkbox.Content className="text-xs">
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            同步到浏览器书签
          </Checkbox.Content>
        </Checkbox>

        {syncToBrowser && pickMode === 'folder' ? (
          <span title={folderHint}>
            <Checkbox
              aria-label="按文件夹配置打标签"
              isSelected={applyFolderTags}
              isDisabled={!folderPath || folderPlan.length === 0}
              onChange={toggleFolderTags}
            >
              <Checkbox.Content className="text-xs">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                按文件夹打标签
              </Checkbox.Content>
            </Checkbox>
          </span>
        ) : null}

        {syncToBrowser && pickMode === 'bookmark' ? (
          <span
            title={
              placeBesideSelected && (siblingLoading || !siblingFolder)
                ? !copySource
                  ? '选择一条书签后，自动切换到它所在的文件夹'
                  : siblingLoading
                    ? '正在查找所选书签所在文件夹…'
                    : '所选书签不在本机浏览器书签中，无法定位同级文件夹'
                : undefined
            }
          >
            <Checkbox
              aria-label="更新文件夹"
              isSelected={placeBesideSelected}
              onChange={(checked) => {
                setPlaceBesideSelected(checked)
                if (!checked) resetPlacement()
              }}
            >
              <Checkbox.Content className="text-xs">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                更新文件夹
              </Checkbox.Content>
            </Checkbox>
          </span>
        ) : null}
      </div>

      {/* 主体：目录树 / 标签面板 / 书签列表占满剩余高度 */}
      {pickMode === 'folder' ? (
        syncToBrowser ? (
          <FolderTreePicker
            folders={browserFolders.folders}
            auto={browserFolders.auto}
            mode={placement.mode}
            folderId={placement.folderId}
            onChange={setPlacement}
            currentPath={state.context.folderPath}
            className="min-h-0 flex-1"
          />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-[var(--field-radius)] border border-dashed border-[var(--border)] p-4 text-center">
            <p className="text-xs text-[var(--muted)]">
              未同步到浏览器书签，目录不可用；切换到「标签」或「书签」模式
            </p>
          </div>
        )
      ) : pickMode === 'tag' ? (
        <TagPalette
          tags={tags}
          selectedIds={state.tagIds}
          onToggle={toggleTag}
          className="min-h-0 flex-1"
        />
      ) : (
        <BookmarkPicker
          bookmarks={summaries}
          tags={tags}
          selectedId={copySourceId}
          onSelect={selectBookmark}
          query={bookmarkQuery}
          onQueryChange={setBookmarkQuery}
          className="min-h-0 flex-1"
        />
      )}

      {/* 底部：状态 + 操作合并成一行，尽量把高度让给目录 / 列表 */}
      <div className="flex flex-none items-center gap-2">
        <div className="flex min-w-0 items-center gap-1 text-xs">
          {bookmark ? (
            <span className={cn('flex min-w-0 items-center gap-1 text-[var(--success)]')}>
              <IconCheck width={13} height={13} className="shrink-0" />
              <span className="truncate">
                已收藏 · {relativeTime(bookmark.createdAt)}
                {bookmark.openCount > 0 ? ` · 打开 ${bookmark.openCount} 次` : ''}
                {bookmark.browserBookmarkId ? ' · 已同步浏览器' : ''}
              </span>
            </span>
          ) : (
            <span className="truncate text-[var(--muted)]">尚未收藏</span>
          )}
          {bookmark ? (
            <Button
              size="sm"
              isIconOnly
              variant="ghost"
              className="size-6 min-h-0 min-w-0 shrink-0 rounded-md p-0 text-[var(--muted)] hover:text-[var(--danger)]"
              aria-label="移入回收站"
              onPress={() => void remove()}
            >
              <IconTrash width={14} height={14} />
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 min-h-0 shrink-0 px-1.5 text-xs"
            onPress={openManage}
          >
            管理
          </Button>
        </div>

        <div className="ms-auto flex shrink-0 items-center gap-1.5">
          {state.context.lastTagIds.length > 0 ? (
            <span title="以上次标签组合极速保存">
              <Button
                size="sm"
                isIconOnly
                variant="secondary"
                isDisabled={saving}
                onPress={() => void save(true)}
              >
                <IconBolt width={15} height={15} />
                <span className="sr-only">极速保存</span>
              </Button>
            </span>
          ) : null}
          <Button variant="primary" isDisabled={saving} onPress={() => void save(false)}>
            {saving ? <Spinner size="sm" /> : bookmark ? '更新收藏' : '保存收藏'}
          </Button>
        </div>
      </div>
    </main>
  )
}
