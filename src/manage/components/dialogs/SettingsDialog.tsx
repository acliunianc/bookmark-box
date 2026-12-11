import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Description, ListBox, Select, Spinner } from '@heroui/react'
import { send } from '../../../shared/messages'
import type { Bookmark, Settings, SnapshotRecord } from '../../../shared/types'
import { formatDateTime } from '../../../shared/utils'
import { BrowserPlacementSelect, useBrowserFolders } from '../../../ui/BrowserFolderSelect'
import { cn } from '../../../ui/cn'
import { Dialog } from '../../../ui/Dialog'
import { useToast } from '../../../ui/toast'
import { ConfirmDialog } from './ConfirmDialog'

interface SettingsDialogProps {
  open: boolean
  settings: Settings
  trashed: Bookmark[]
  onClose: () => void
  onUpdateSettings: (patch: Partial<Settings>) => Promise<void>
  onDataChanged: () => Promise<void>
  /** 清空本地数据后：刷新并丢掉仍指向旧数据的筛选 / 选中态 */
  onCleared: () => Promise<void>
}

const KIND_LABEL: Record<SnapshotRecord['kind'], string> = {
  full: '全库快照',
  tree: '文件树快照',
  undo: '撤销记录',
}

/** 设置页的锚点：顺序与下方 section 一致 */
const SECTIONS = [
  { id: 'shortcuts', label: '快捷键' },
  { id: 'search', label: '收藏与检索' },
  { id: 'browser', label: '书签同步' },
  { id: 'trash', label: '回收站' },
  { id: 'snapshots', label: '快照' },
  { id: 'danger', label: '清理数据' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

/** 找到最近的纵向滚动容器（设置弹窗的 Modal.Body 通常就是它） */
function scrollParentOf(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

export function SettingsDialog({
  open,
  settings,
  trashed,
  onClose,
  onUpdateSettings,
  onDataChanged,
  onCleared,
}: SettingsDialogProps) {
  const toast = useToast()
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [confirmPurge, setConfirmPurge] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [shortcuts, setShortcuts] = useState<chrome.commands.Command[]>([])
  /* 锚点导航：当前高亮的区块 */
  const [activeSection, setActiveSection] = useState<SectionId>('shortcuts')
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLElement | null>>>({})
  /* 打开设置时才去读本机浏览器书签的文件夹（用于选放置位置） */
  const browserFolders = useBrowserFolders(open)

  const loadSnapshots = async () => {
    setLoading(true)
    try {
      const result = await send('snapshot/list', {})
      setSnapshots(result.snapshots.filter((snapshot) => snapshot.kind !== 'undo'))
    } catch (error) {
      toast.danger(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }

  const refreshShortcuts = () => {
    void chrome.commands.getAll().then(setShortcuts).catch(() => setShortcuts([]))
  }

  /** 全局快捷键只能在浏览器自己的快捷键页里改，扩展没有写入接口 */
  const openShortcutPage = async () => {
    const url = /Edg\//.test(navigator.userAgent)
      ? 'edge://extensions/shortcuts'
      : 'chrome://extensions/shortcuts'
    try {
      await chrome.tabs.create({ url })
    } catch {
      try {
        await navigator.clipboard.writeText(url)
        toast.success(`已复制 ${url}`, { description: '请粘贴到地址栏后回车，在 BookmarkBox 一行里指定按键' })
      } catch {
        toast.danger(`请在地址栏打开 ${url}，找到 BookmarkBox 后指定按键`)
      }
    }
  }

  useEffect(() => {
    if (!open) return
    void loadSnapshots()
    refreshShortcuts()
    window.addEventListener('focus', refreshShortcuts)
    return () => window.removeEventListener('focus', refreshShortcuts)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /* 滚动时更新当前所在区块：取顶部越过观察线的最后一个 section */
  useEffect(() => {
    if (!open) return
    const scroller = scrollParentOf(bodyRef.current)
    if (!scroller) return

    const sync = () => {
      const threshold = scroller.getBoundingClientRect().top + 24
      let current: SectionId = SECTIONS[0].id
      for (const section of SECTIONS) {
        const element = sectionRefs.current[section.id]
        if (!element) continue
        if (element.getBoundingClientRect().top <= threshold) current = section.id
      }
      /* 滚到底部时强制高亮最后一项，避免短区块永远选不中 */
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
        current = SECTIONS[SECTIONS.length - 1].id
      }
      setActiveSection(current)
    }

    sync()
    scroller.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    return () => {
      scroller.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
    }
  }, [open])

  /** 跳到某个区块：滚到容器内对应位置，并把焦点交出去让高亮即时更新 */
  const jumpTo = (id: SectionId) => {
    const scroller = scrollParentOf(bodyRef.current)
    const element = sectionRefs.current[id]
    if (!scroller || !element) return
    const offset =
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      8
    scroller.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' })
    setActiveSection(id)
  }

  const applyTheme = async (theme: Settings['theme']) => {    await onUpdateSettings({ theme })
    const resolved =
      theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : theme
    document.documentElement.dataset.theme = resolved
  }

  const restore = async (id: number) => {
    try {
      await send('snapshot/restore', { id })
      await onDataChanged()
      await loadSnapshots()
      toast.success('已回滚到该快照')
    } catch (error) {
      toast.danger(error instanceof Error ? error.message : String(error))
    }
  }

  const restoreBookmark = async (id: string) => {
    await send('bookmark/restore', { ids: [id] })
    await onDataChanged()
    toast.success('已恢复到书签列表')
  }

  const purge = async (ids?: string[]) => {
    await send('bookmark/purge', ids ? { ids } : {})
    await onDataChanged()
    toast.success('已彻底删除')
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title="设置"
        width={860}
        height={640}
        footer={
          <Button variant="ghost" onPress={onClose}>
            关闭
          </Button>
        }
      >
        <div className="flex items-start gap-5">
          {/* 锚点导航：竖排固定在左侧，点一下跳到对应区块 */}
          <nav
            aria-label="设置分区"
            className="sticky top-0 z-10 flex w-36 shrink-0 flex-col gap-0.5 border-e border-[var(--separator)] pe-3"
          >
            {SECTIONS.map((section) => {
              const active = activeSection === section.id
              const danger = section.id === 'danger'
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => jumpTo(section.id)}
                  aria-current={active ? 'true' : undefined}
                  className={cn(
                    'w-full rounded-md px-2.5 py-1.5 text-start text-[13px] leading-5 transition',
                    active
                      ? danger
                        ? 'bg-[var(--danger)]/15 font-medium text-[var(--danger)]'
                        : 'bg-[var(--accent)]/20 font-medium text-[var(--foreground)]'
                      : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]',
                  )}
                >
                  {section.label}
                </button>
              )
            })}
          </nav>

          <div ref={bodyRef} className="flex min-w-0 flex-1 flex-col gap-7">
            <section
              ref={(node) => {
                sectionRefs.current.shortcuts = node
              }}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium">快捷键</h3>
                <Button size="sm" variant="primary" onPress={() => void openShortcutPage()}>
                  指定快捷键
                </Button>
              </div>
              <ul className="rounded-[var(--radius)] border border-[var(--border)]">
                {shortcuts.length === 0 ? (
                  <li className="px-3 py-2 text-xs text-[var(--muted)]">当前环境读不到快捷键</li>
                ) : (
                  shortcuts.map((command) => (
                    <li
                      key={command.name}
                      className="flex items-center gap-3 border-b border-[var(--separator)] px-3 py-2 text-xs last:border-b-0"
                    >
                      <span className="min-w-0 flex-1">{command.description || command.name}</span>
                      <span className="shrink-0 rounded bg-[var(--default)] px-1.5 py-0.5 tabular-nums">
                        {command.shortcut || '未设置'}
                      </span>
                    </li>
                  ))
                )}
              </ul>
              <p className="text-xs text-[var(--muted)]">
                点「指定快捷键」会打开浏览器的扩展快捷键页。在 BookmarkBox 那一行里改按键；改完回到这里会显示最新结果。默认「打开管理页」是 Alt+Shift+M，和浏览器快捷键冲突时要在该页重设。
              </p>
            </section>

            <section
              ref={(node) => {
                sectionRefs.current.search = node
              }}
              className="flex flex-col gap-3"
            >
              <h3 className="text-sm font-medium">收藏与检索</h3>

              <Checkbox
                aria-label="规范化 URL 时剔除追踪参数"
                isSelected={settings.removeTrackingParams}
                onChange={(value) => void onUpdateSettings({ removeTrackingParams: value })}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  规范化 URL 时剔除追踪参数
                </Checkbox.Content>
                <Description>
                  utm_* / spm / from / fbclid / gclid 等，用于更准确的书签去重
                </Description>
              </Checkbox>

              <Checkbox
                aria-label="忽略 URL 的 #锚点"
                isSelected={settings.ignoreFragment}
                onChange={(value) => void onUpdateSettings({ ignoreFragment: value })}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  忽略 URL 的 #锚点
                </Checkbox.Content>
                <Description>同一页面的不同锚点视为同一条书签</Description>
              </Checkbox>

              <div className="flex items-center gap-3">
                <span className="w-20 shrink-0 text-sm text-[var(--muted)]">主题</span>
                <Select
                  className="w-40"
                  variant="secondary"
                  aria-label="主题"
                  selectedKey={settings.theme}
                  onSelectionChange={(key) => {
                    if (key != null) void applyTheme(String(key) as Settings['theme'])
                  }}
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="system" textValue="跟随系统">
                        跟随系统
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                      <ListBox.Item id="light" textValue="浅色">
                        浅色
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                      <ListBox.Item id="dark" textValue="深色">
                        深色
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            </section>

            <section
              ref={(node) => {
                sectionRefs.current.browser = node
              }}
              className="flex flex-col gap-3"
            >
              <h3 className="text-sm font-medium">浏览器书签同步</h3>

              <Checkbox
                aria-label="收藏时同步写入本机浏览器书签"
                isSelected={settings.syncToBrowser}
                onChange={(value) => void onUpdateSettings({ syncToBrowser: value })}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  收藏时同步写入本机浏览器书签
                </Checkbox.Content>
                <Description>浮动窗收藏时默认勾选，单次也可取消；需要扩展的「书签」权限</Description>
              </Checkbox>

              <div className="flex items-center gap-3">
                <span className="w-20 shrink-0 text-sm text-[var(--muted)]">放置位置</span>
                <BrowserPlacementSelect
                  className="w-72"
                  folders={browserFolders.folders}
                  auto={browserFolders.auto}
                  mode={settings.browserFolderMode}
                  folderId={settings.browserFolderId}
                  isDisabled={!settings.syncToBrowser}
                  onChange={({ mode, folderId }) =>
                    void onUpdateSettings({ browserFolderMode: mode, browserFolderId: folderId })
                  }
                />
              </div>
            </section>

          <section
            ref={(node) => {
              sectionRefs.current.trash = node
            }}
            className="flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">回收站（{trashed.length}）</h3>
              {trashed.length > 0 ? (
                <Button size="sm" variant="danger-soft" onPress={() => setConfirmPurge(true)}>
                  清空回收站
                </Button>
              ) : null}
            </div>
            {trashed.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">回收站为空（删除的书签保留 30 天）</p>
            ) : (
              <ul className="max-h-52 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
                {trashed.map((bookmark) => (
                  <li
                    key={bookmark.id}
                    className="flex items-center gap-2 border-b border-[var(--separator)] px-3 py-2 text-xs last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate" title={bookmark.url}>
                      {bookmark.title}
                    </span>
                    <span className="shrink-0 text-[var(--muted)]">
                      {formatDateTime(bookmark.deletedAt)}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => void restoreBookmark(bookmark.id)}
                    >
                      恢复
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => void purge([bookmark.id])}
                    >
                      彻底删除
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            ref={(node) => {
              sectionRefs.current.snapshots = node
            }}
            className="flex flex-col gap-3"
          >
            <h3 className="text-sm font-medium">安全快照（最近 3 份）</h3>
            {loading ? (
              <Spinner size="sm" />
            ) : snapshots.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">还没有快照，导入书签或备份时会自动生成</p>
            ) : (
              <ul className="rounded-[var(--radius)] border border-[var(--border)]">
                {snapshots.map((snapshot) => (
                  <li
                    key={snapshot.id}
                    className="flex items-center gap-2 border-b border-[var(--separator)] px-3 py-2 text-xs last:border-b-0"
                  >
                    <span className="shrink-0 rounded bg-[var(--default)] px-1.5 py-0.5">
                      {KIND_LABEL[snapshot.kind]}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{snapshot.label}</span>
                    <span className="shrink-0 text-[var(--muted)]">
                      {formatDateTime(snapshot.createdAt)}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => void restore(snapshot.id as number)}
                    >
                      回滚
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            ref={(node) => {
              sectionRefs.current.danger = node
            }}
            className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--danger)]/30 p-3"
          >
            <h3 className="text-sm font-medium text-[var(--danger)]">清理数据</h3>
            <p className="text-xs text-[var(--muted)]">
              清空本插件里的书签、标签、分组、文件树、回收站和快照。主题与同步设置会保留，浏览器里的书签不会被删除。此操作无法撤销。
            </p>
            <div>
              <Button
                size="sm"
                variant="danger"
                isDisabled={clearing}
                onPress={() => setConfirmClear(true)}
              >
                清空全部数据
              </Button>
            </div>
          </section>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmPurge}
        title="清空回收站"
        message={`将彻底删除 ${trashed.length} 条书签，且无法恢复。确认继续？`}
        confirmLabel="彻底删除"
        danger
        onConfirm={() => {
          setConfirmPurge(false)
          void purge()
        }}
        onCancel={() => setConfirmPurge(false)}
      />

      <ConfirmDialog
        open={confirmClear}
        title="清空全部数据"
        message="将删除本插件中的全部书签、标签、分组、文件树、回收站和快照，且无法恢复。浏览器书签和设置项会保留。确认继续？"
        confirmLabel="清空"
        danger
        pending={clearing}
        onConfirm={() => {
          setClearing(true)
          void (async () => {
            try {
              await send('data/clear', {})
              setConfirmClear(false)
              setSnapshots([])
              await onCleared()
              toast.success('本地数据已清空')
            } catch (error) {
              toast.danger(error instanceof Error ? error.message : String(error))
            } finally {
              setClearing(false)
            }
          })()
        }}
        onCancel={() => {
          if (!clearing) setConfirmClear(false)
        }}
      />
    </>
  )
}
