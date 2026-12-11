import { useMemo, useState } from 'react'
import { Button, Spinner } from '@heroui/react'
import { normalizeUrl } from '../../../core/normalizeUrl'
import { folderTagPlan, parseBrowserTree, toFolderNode, walkFolderTree } from '../../../core/parseTree'
import { send, type SyncBrowserResult } from '../../../shared/messages'
import type { Bookmark, FolderMode, FolderNode, Settings } from '../../../shared/types'
import { Dialog } from '../../../ui/Dialog'
import { useToast } from '../../../ui/toast'
import { ImportFolderPlan } from '../ImportFolderPlan'

interface SyncBrowserDialogProps {
  open: boolean
  bookmarks: Bookmark[]
  /** 回收站里的书签也算「本地已有」，同步时不会重新补进来 */
  trashed: Bookmark[]
  settings: Settings
  /** 当前文件树快照：已存在文件夹的配置就沿用它的 */
  tree: {
    root: FolderNode
    folderModes?: Record<string, FolderMode>
    folderAutoTag?: boolean
  } | null
  onClose: () => void
  onSynced: () => Promise<void>
}

interface ScanState {
  total: number
  fresh: number
  duplicate: number
  folders: number
  /** 浏览器里新出现、且下面有本地没有的书签的文件夹路径 */
  newPaths: Set<string>
  root: FolderNode
}

/** 收集树里所有文件夹路径 */
function collectPaths(root: FolderNode): Set<string> {
  const paths = new Set<string>()
  walkFolderTree(root, (node) => paths.add(node.path))
  return paths
}

/** 某条书签路径上的每一层文件夹 */
function pathSegments(path: string): string[] {
  const out: string[] = []
  let acc = ''
  for (const name of path.split('/').filter(Boolean)) {
    acc = acc ? `${acc}/${name}` : name
    out.push(acc)
  }
  return out
}

/**
 * 从浏览器书签同步：只补本地库里没有的书签。
 * 和「导入」的区别是不用把所有文件夹重新配置一遍——已存在的文件夹沿用旧配置，
 * 只有浏览器里新出现的文件夹才需要在这里指定处理方式。
 */
export function SyncBrowserDialog({
  open,
  bookmarks,
  trashed,
  settings,
  tree,
  onClose,
  onSynced,
}: SyncBrowserDialogProps) {
  const toast = useToast()
  const [scan, setScan] = useState<ScanState | null>(null)
  const [busy, setBusy] = useState(false)
  const [newFolderModes, setNewFolderModes] = useState<Record<string, FolderMode>>({})
  const [report, setReport] = useState<SyncBrowserResult | null>(null)

  const known = useMemo(
    () => new Set([...bookmarks, ...trashed].map((item) => item.normUrl)),
    [bookmarks, trashed],
  )

  const reset = () => {
    setScan(null)
    setBusy(false)
    setNewFolderModes({})
    setReport(null)
  }

  const close = () => {
    reset()
    onClose()
  }

  /**
   * 最终生效的配置 = 旧配置里「已存在文件夹」的部分 + 这次为新文件夹选的方式。
   * 旧配置里已经不存在于树上的路径会被丢掉。
   */
  const mergedFolderModes = useMemo(() => {
    const base: Record<string, FolderMode> = {}
    if (tree) {
      const existing = collectPaths(tree.root)
      for (const [path, mode] of Object.entries(tree.folderModes ?? {})) {
        if (existing.has(path)) base[path] = mode
      }
    }
    return { ...base, ...newFolderModes }
  }, [tree, newFolderModes])

  const autoTag = tree?.folderAutoTag !== false

  /** 新文件夹会生成哪些标签 */
  const planTags = useMemo(() => {
    if (!scan) return []
    const names = new Set<string>()
    for (const path of scan.newPaths) {
      for (const entry of folderTagPlan(path, mergedFolderModes, autoTag)) names.add(entry.name)
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  }, [scan, mergedFolderModes, autoTag])

  const preview = async () => {
    setBusy(true)
    try {
      const raw = await chrome.bookmarks.getTree()
      const parsed = parseBrowserTree(raw)
      const existingPaths = tree ? collectPaths(tree.root) : new Set<string>()

      const freshUrls = new Set<string>()
      let duplicate = 0
      const newPaths = new Set<string>()

      for (const item of parsed.items) {
        const normUrl = normalizeUrl(item.url, settings)
        if (!normUrl) continue
        if (known.has(normUrl)) {
          duplicate += 1
          continue
        }
        freshUrls.add(normUrl)
        /* 只有这条书签路径上「浏览器有、旧树没有」的文件夹才需要配置 */
        for (const segment of pathSegments(item.path)) {
          if (!existingPaths.has(segment)) newPaths.add(segment)
        }
      }

      const root = toFolderNode(parsed.root)
      let folders = 0
      walkFolderTree(root, (node) => {
        if (node.path !== root.path) folders += 1
      })

      setScan({ total: parsed.items.length, fresh: freshUrls.size, duplicate, folders, newPaths, root })
      setNewFolderModes({})
    } catch (error) {
      toast.danger(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    try {
      const result = await send('tree/syncBrowser', {
        folderModes: mergedFolderModes,
        autoTag,
      })
      setReport(result)
      await onSynced()
      if (result.added === 0) toast.success('本地已是最新，没有需要同步的书签')
      else toast.success(`同步完成，新增 ${result.added} 条书签`)
    } catch (error) {
      toast.danger(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="从浏览器书签同步"
      description="只把本地库里还没有的书签补进来；已有书签与已配置文件夹都不动"
      width={680}
      footer={
        <>
          <Button variant="ghost" onPress={close} isDisabled={busy}>
            {report ? '关闭' : '取消'}
          </Button>
          {report ? null : scan ? (
            <Button variant="ghost" onPress={() => setScan(null)} isDisabled={busy}>
              上一步
            </Button>
          ) : null}
          {report ? null : (
            <Button
              variant="primary"
              onPress={() => void (scan ? run() : preview())}
              isDisabled={busy || (scan !== null && scan.fresh === 0)}
            >
              {busy ? <Spinner size="sm" /> : scan ? `开始同步（${scan.fresh} 条）` : '扫描浏览器书签'}
            </Button>
          )}
        </>
      }
    >
      {report ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            新增 <strong>{report.added}</strong> 条 · 跳过（本地已有）{' '}
            <strong>{report.skipped}</strong> 条
          </p>
          <p className="text-xs text-[var(--muted)]">
            {report.tagsCreated > 0 ? `自动新建标签 ${report.tagsCreated} 个` : '未新建标签'}
            {report.groupsCreated > 0 ? ` · 新建分组 ${report.groupsCreated} 个` : ''}
            {report.tagsGrouped > 0 ? ` · 归入分组标签 ${report.tagsGrouped} 个` : ''}
          </p>
          <p className="text-xs text-[var(--muted)]">同步前已自动保留文件树快照。</p>
        </div>
      ) : scan ? (
        <div className="flex flex-col gap-4">
          <div className="rounded-[var(--radius)] bg-[var(--surface-secondary)] px-3 py-2 text-xs">
            <p>
              浏览器里共 <strong>{scan.total}</strong> 条书签 · 文件夹 <strong>{scan.folders}</strong> 个
            </p>
            <p className="mt-1">
              本次将新增 <strong className="text-[var(--success)]">{scan.fresh}</strong> 条
              {scan.duplicate > 0 ? `，跳过本地已有的 ${scan.duplicate} 条` : ''}
            </p>
            {scan.fresh === 0 ? (
              <p className="mt-1 text-[var(--muted)]">没有新书签，无需同步。</p>
            ) : null}
          </div>

          {tree ? (
            <div className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2">
              <p className="text-xs font-medium">已存在的文件夹</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                沿用上次导入时的处理方式，本次不改动
                {autoTag ? '' : '（当时关闭了按文件夹生成标签）'}。
              </p>
            </div>
          ) : (
            <div className="rounded-[var(--radius)] border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2">
              <p className="text-xs text-[var(--warning)]">
                还没有导入过书签树，下面所有文件夹都会被当作新文件夹。
              </p>
            </div>
          )}

          {scan.newPaths.size === 0 ? (
            <div className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 text-xs text-[var(--muted)]">
              没有新文件夹，新书签直接按已存在文件夹的配置生成标签。
            </div>
          ) : (
            <ImportFolderPlan
              root={scan.root}
              folderModes={newFolderModes}
              onChange={setNewFolderModes}
              visiblePaths={scan.newPaths}
              defaultExpandAll
              title={`新文件夹处理方式（${scan.newPaths.size} 个）`}
              description="只列出浏览器里新出现、且下面有本地没有的书签的文件夹。已存在的文件夹沿用上次的配置，不在这里显示。每层默认生成同名标签，分组只有一层。"
            />
          )}

          {planTags.length > 0 ? (
            <p className="text-xs text-[var(--muted)]">
              新文件夹将生成标签：
              {planTags
                .slice(0, 12)
                .map((name) => `#${name}`)
                .join(' ')}
              {planTags.length > 12 ? ` 等 ${planTags.length} 个` : ''}
            </p>
          ) : null}

          <p className="text-xs text-[var(--muted)]">
            同步会同时把文件树更新为浏览器当前的书签结构。
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-[var(--muted)]">
            读取本机浏览器书签，与本地库比对 URL，只补进本地没有的那些。
          </p>
          <ul className="list-disc ps-5 text-xs text-[var(--muted)]">
            <li>已有书签的标题、标签、回收站状态都不改动</li>
            <li>已存在的文件夹沿用上次导入时的处理方式，不需要重新配置</li>
            <li>浏览器里新出现的文件夹，扫描后会单独列出来让你指定处理方式</li>
            <li>同步前会自动保留一份文件树快照，可回滚</li>
          </ul>
        </div>
      )}
    </Dialog>
  )
}
