'use client';

import React from 'react';
import { Workflow } from 'lucide-react';
import {
  useCanvasWorkflowBridge,
  type CanvasWorkflowSummary,
} from '../platform/workflow-bridge';
import { useCanvasLocale } from '../platform/canvas-locale';
import styles from './CanvasWorkflowPicker.module.css';

export function WorkflowDockIcon({ size = 17 }: { size?: number }) {
  return <Workflow size={size} strokeWidth={1.75} aria-hidden="true" />;
}

export function CanvasWorkflowPicker({
  open,
  onSelectWorkflow,
  onClose,
}: {
  open: boolean;
  onSelectWorkflow: (summary: CanvasWorkflowSummary) => void;
  onClose: () => void;
}) {
  const bridge = useCanvasWorkflowBridge();
  const locale = useCanvasLocale();
  const isZh = locale !== 'en';
  const [items, setItems] = React.useState<CanvasWorkflowSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (!open || !bridge) return;
    let cancelled = false;
    setLoading(true);
    void bridge
      .listWorkflows()
      .then(list => {
        if (!cancelled) setItems(list);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, bridge]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(item => item.title.toLowerCase().includes(q));
  }, [items, query]);

  const statusText = (status: string | undefined) => {
    if (status === 'running') return isZh ? '运行中' : 'Running';
    if (status === 'approval') return isZh ? '待确认' : 'Waiting';
    if (status === 'done') return isZh ? '上次成功' : 'Done';
    if (status === 'failed') return isZh ? '上次失败' : 'Failed';
    return isZh ? '未运行' : 'Ready';
  };

  return (
    <div
      className={`${styles.popover} nodrag nopan`}
      onPointerDown={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
    >
      <div className={styles.header}>
        <span className={styles.title}>{isZh ? '置入工作流' : 'Insert Workflow'}</span>
        {bridge && (
          <button
            type="button"
            className={styles.manageLink}
            onClick={() => {
              onClose();
              bridge.openWorkflowEditor();
            }}
          >
            {isZh ? '打开工作流页 ↗' : 'Manage ↗'}
          </button>
        )}
      </div>

      <div className={styles.searchWrap}>
        <input
          type="text"
          className={styles.searchInput}
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={isZh ? '搜索已保存的工作流…' : 'Search workflows…'}
          autoFocus
        />
      </div>

      <div className={styles.list}>
        {loading ? (
          <div className={styles.empty}>{isZh ? '正在读取工作流…' : 'Loading workflows…'}</div>
        ) : filtered.length === 0 ? (
          <div className={styles.empty}>
            <span>{query ? (isZh ? '没有找到匹配的工作流' : 'No matching workflows') : (isZh ? '还没有保存的工作流' : 'No workflows yet')}</span>
            {bridge && (
              <button
                type="button"
                className={styles.emptyAction}
                onClick={() => {
                  onClose();
                  bridge.openWorkflowEditor();
                }}
              >
                {isZh ? '去创建第一条工作流' : 'Create a workflow'}
              </button>
            )}
          </div>
        ) : (
          filtered.map(item => (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              className={styles.row}
              onClick={() => {
                onSelectWorkflow(item);
                onClose();
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectWorkflow(item);
                  onClose();
                }
              }}
            >
              <span className={styles.rowIcon}>
                <WorkflowDockIcon size={15} />
              </span>
              <span className={styles.rowMain}>
                <span className={styles.rowTitle}>{item.title}</span>
                <span className={styles.rowMeta}>
                  <span className={styles.statusDot} data-status={item.lastRun?.status === 'approval' ? 'waiting' : (item.lastRun?.status ?? 'idle')} />
                  <span>{isZh ? `${item.steps} 步` : `${item.steps} steps`}</span>
                  <span>·</span>
                  <span>{statusText(item.lastRun?.status)}</span>
                </span>
              </span>
              {bridge && (
                <button
                  type="button"
                  className={styles.editBtn}
                  title={isZh ? '去工作流页面编辑' : 'Edit workflow'}
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    bridge.openWorkflowEditor(item.id);
                  }}
                >
                  {isZh ? '编辑' : 'Edit'}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
