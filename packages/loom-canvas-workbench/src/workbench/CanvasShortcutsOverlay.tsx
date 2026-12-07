import { Keyboard, X } from 'lucide-react';
import { useCanvasLocale } from '../platform/canvas-locale';

interface ShortcutEntry {
  readonly keys: readonly string[];
  readonly label: string;
}

interface ShortcutGroup {
  readonly title: string;
  readonly items: readonly ShortcutEntry[];
}

const SHORTCUT_GROUPS_ZH: readonly ShortcutGroup[] = [
  {
    title: '视图与画布',
    items: [
      { keys: ['V'], label: '选择指针工具' },
      { keys: ['H'], label: '抓手拖动画布' },
      { keys: ['Space'], label: '按住临时拖动' },
      { keys: ['⇧', '1'], label: '适配全览画布' },
      { keys: ['⇧', '2'], label: '聚焦选中卡片' },
      { keys: ['⌘', '0'], label: '重置缩放 100%' },
      { keys: ['+', '/','-'], label: '放大 / 缩小视图' },
    ],
  },
  {
    title: '选中与整理',
    items: [
      { keys: ['⌘', 'F'], label: '搜索画布文件与素材' },
      { keys: ['⌘', 'A'], label: '全选卡片' },
      { keys: ['Tab'], label: '下一张卡片（⇧ 反选）' },
      { keys: ['Esc'], label: '取消选中 / 退出编辑' },
      { keys: ['↑', '↓', '←', '→'], label: '微调 1px（⇧ 移动 10px）' },
      { keys: ['⌘', 'G'], label: '合并成组' },
      { keys: ['⌘', '⇧', 'G'], label: '取消成组' },
      { keys: ['⌥', '⇧', 'F'], label: '整理画布（支持还原）' },
      { keys: ['⌘', '⇧', 'L'], label: '锁定 / 解锁位置' },
      { keys: [']', '/', '['], label: '置顶 / 置底图层' },
    ],
  },
  {
    title: '编辑与快捷新建',
    items: [
      { keys: ['⌘', 'Z'], label: '撤销操作' },
      { keys: ['⌘', '⇧', 'Z'], label: '重做操作' },
      { keys: ['⌘', 'D'], label: '原地复制卡片（保留连线）' },
      { keys: ['⌥', '拖动'], label: '拖动克隆副本（保留连线）' },
      { keys: ['⌘', 'C'], label: '复制选中卡片' },
      { keys: ['⌘', 'X'], label: '剪切选中卡片' },
      { keys: ['⌘', 'V'], label: '粘贴卡片 / 图片 / 文字' },
      { keys: ['⌫'], label: '删除选中卡片或连线' },
      { keys: ['T', 'I', 'W'], label: '新建文本 / 图片 / 白板卡' },
    ],
  },
];

const SHORTCUT_GROUPS_EN: readonly ShortcutGroup[] = [
  {
    title: 'View & Canvas',
    items: [
      { keys: ['V'], label: 'Select tool' },
      { keys: ['H'], label: 'Hand pan tool' },
      { keys: ['Space'], label: 'Hold to pan temporarily' },
      { keys: ['⇧', '1'], label: 'Fit all to view' },
      { keys: ['⇧', '2'], label: 'Focus selection' },
      { keys: ['⌘', '0'], label: 'Reset zoom to 100%' },
      { keys: ['+', '/', '-'], label: 'Zoom in / out' },
    ],
  },
  {
    title: 'Selection & Arrange',
    items: [
      { keys: ['⌘', 'F'], label: 'Search files & assets' },
      { keys: ['⌘', 'A'], label: 'Select all cards' },
      { keys: ['Tab'], label: 'Next card (⇧ previous)' },
      { keys: ['Esc'], label: 'Clear selection / exit edit' },
      { keys: ['↑', '↓', '←', '→'], label: 'Nudge 1px (⇧ 10px)' },
      { keys: ['⌘', 'G'], label: 'Group selection' },
      { keys: ['⌘', '⇧', 'G'], label: 'Ungroup' },
      { keys: ['⌥', '⇧', 'F'], label: 'Tidy canvas (reversible)' },
      { keys: ['⌘', '⇧', 'L'], label: 'Lock / unlock position' },
      { keys: [']', '/', '['], label: 'Bring to front / send to back' },
    ],
  },
  {
    title: 'Edit & Quick Create',
    items: [
      { keys: ['⌘', 'Z'], label: 'Undo' },
      { keys: ['⌘', '⇧', 'Z'], label: 'Redo' },
      { keys: ['⌘', 'D'], label: 'Duplicate in place (keep edges)' },
      { keys: ['⌥', 'Drag'], label: 'Drag to clone (keep edges)' },
      { keys: ['⌘', 'C'], label: 'Copy selected cards' },
      { keys: ['⌘', 'X'], label: 'Cut selected cards' },
      { keys: ['⌘', 'V'], label: 'Paste cards / images / text' },
      { keys: ['⌫'], label: 'Delete selected cards or edges' },
      { keys: ['T', 'I', 'W'], label: 'New Text / Image / Whiteboard' },
    ],
  },
];

export function CanvasShortcutsOverlay({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const isZh = useCanvasLocale() === 'zh-CN';
  if (!open) return null;
  const groups = isZh ? SHORTCUT_GROUPS_ZH : SHORTCUT_GROUPS_EN;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '画布快捷键指南' : 'Canvas keyboard shortcuts'}
      className="loom-shortcuts-overlay nodrag nopan"
      onPointerDown={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
      onWheel={event => event.stopPropagation()}
    >
      <div className="loom-shortcuts-dialog">
        <header className="loom-shortcuts-head">
          <div className="loom-shortcuts-title-wrap">
            <span className="loom-shortcuts-icon">
              <Keyboard size={16} strokeWidth={1.75} aria-hidden="true" />
            </span>
            <div>
              <h2>{isZh ? '画布快捷键' : 'Canvas shortcuts'}</h2>
              <p>
                {isZh ? (
                  <>按 <kbd>?</kbd> 随时打开或关闭此面板</>
                ) : (
                  <>Press <kbd>?</kbd> anytime to toggle this panel</>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="loom-shortcuts-close"
            aria-label={isZh ? '关闭快捷键面板' : 'Close shortcuts'}
            onClick={onClose}
          >
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        <div className="loom-shortcuts-grid">
          {groups.map(group => (
            <section key={group.title} className="loom-shortcuts-col">
              <h3>{group.title}</h3>
              <ul>
                {group.items.map(item => (
                  <li key={item.label} className="loom-shortcuts-row">
                    <span>{item.label}</span>
                    <span className="loom-shortcuts-keys">
                      {item.keys.map((key, idx) =>
                        key === '/' ? (
                          <span key={idx} className="loom-shortcuts-slash">/</span>
                        ) : (
                          <kbd key={idx}>{key}</kbd>
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
