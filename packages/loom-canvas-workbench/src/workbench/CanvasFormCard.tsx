'use client';

import React from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { useCanvasLocale } from '../platform/canvas-locale';
import type { CanvasWorkflowStepStatus } from '../platform/workflow-bridge';
import styles from './CanvasFormCard.module.css';

export type CanvasFormCardRole = 'trigger' | 'asset' | 'approval' | 'condition' | 'output';

export type CanvasFormQuestion = {
  id: string;
  prompt: string;
  options: string[];
  multi?: boolean;
  allowOther?: boolean;
};

export type CanvasApprovalCandidate = {
  id: string;
  tag: string;
  title: string;
  desc: string;
  imageSrc?: string;
};

export type CanvasFormCardNode = {
  id: string;
  /** Which spread-out workflow instance owns this form card (if any). */
  flowInstanceId?: string;
  workflowId?: string;
  workflowNodeId?: string;
  role: CanvasFormCardRole;
  title: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  /** Editable text value (for trigger brief / asset material). */
  textValue?: string;
  /** Placeholder / default value mirrored from workflow definition. */
  defaultText?: string;
  /** Prompt / rule / target description for approval, condition, output. */
  description?: string;
  /** Approval structured questions JSON or parsed list. */
  questionsJson?: string;
  /** Approval confirmation mode: 'form' (questions) or 'select' (candidate picking / accept). */
  confirmMode?: 'form' | 'select';
  /** Approval form mode: 'manual' (preset questions) or 'auto' (AI real-time questions). */
  formMode?: 'manual' | 'auto';
  /** Optional guidance for AI real-time question generation. */
  autoInstruction?: string;
  /** Candidate selection rule for 'select' mode. */
  selectMode?: 'single' | 'multiple' | 'none';
  /** Custom primary confirm button label for 'select' mode. */
  continueLabel?: string;
  /** Whether upstream regeneration ("打回重做") is enabled. */
  allowRegenerate?: boolean;
  /** Whether feedback note is required in 'select' mode. */
  feedbackRequired?: boolean;
  /** Output target label ('notify' | 'file' | ...). */
  outputTarget?: string;
};

export type CanvasFormWiredInput = {
  sourceNodeId: string;
  label: string;
  text?: string;
  imagePath?: string;
};

export type CanvasFormLiveState = {
  status: CanvasWorkflowStepStatus | 'idle';
  stepId?: string;
  output?: string | null;
  branch?: string | null;
  error?: string | null;
  runActive?: boolean;
  /** Live-synced approval configuration from the latest workflow definition. */
  confirmMode?: 'form' | 'select';
  formMode?: 'manual' | 'auto';
  autoInstruction?: string;
  selectMode?: 'single' | 'multiple' | 'none';
  continueLabel?: string;
  allowRegenerate?: boolean;
  feedbackRequired?: boolean;
  liveDescription?: string;
  liveQuestionsJson?: string;
  /** Directly connected upstream outputs extracted as selectable candidates. */
  upstreamCandidates?: CanvasApprovalCandidate[];
  /** Workflow node IDs of directly connected upstream steps for "打回重做". */
  upstreamNodeIds?: string[];
};

export type CanvasFormCardData = {
  node: CanvasFormCardNode;
  connectedInputs: CanvasFormWiredInput[];
  live?: CanvasFormLiveState;
  onPatchNode: (nodeId: string, patch: Partial<CanvasFormCardNode>) => void;
  onRemove: (nodeId: string) => void;
  onRunFlow?: () => void;
  onStopFlow?: () => void;
  onRetryStep?: (stepId: string) => void;
  onRetryUpstream?: (upstreamNodeId: string, feedback?: string) => void;
  onDecideApproval?: (stepId: string, approved: boolean, response?: string) => void;
  onOpenWorkflowEditor?: () => void;
};

function RoleIcon({ role }: { role: CanvasFormCardRole }) {
  if (role === 'trigger') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M9 1.8 3.6 9h4.1L7 14.2 12.4 7H8.3L9 1.8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    );
  }
  if (role === 'asset') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" stroke="currentColor" strokeWidth="1.35" />
        <path d="M5 6.2h6M5 9.2h4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </svg>
    );
  }
  if (role === 'approval') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.35" />
        <path d="M5.6 8.2 7.3 9.9 10.6 6.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (role === 'condition') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.2 13.8 8 8 13.8 2.2 8 8 2.2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8.5 13 3.2 9.8 13 7.8 9.2 3 8.5Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

function parseQuestions(...raws: Array<string | null | undefined>): CanvasFormQuestion[] {
  for (const raw of raws) {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      let list: unknown[] = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.__askMeQuestions)) list = obj.__askMeQuestions;
        else if (Array.isArray(obj.questions)) list = obj.questions;
      }
      const out: CanvasFormQuestion[] = [];
      list.forEach((item, index) => {
        if (!item || typeof item !== 'object') return;
        const rec = item as Record<string, unknown>;
        const prompt = typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim()
          : typeof rec.prompt === 'string' && rec.prompt.trim()
            ? rec.prompt.trim()
            : typeof rec.question === 'string' && rec.question.trim()
              ? rec.question.trim()
              : '';
        if (!prompt) return;
        const isTextOnly = rec.type === 'text';
        const rawOptions = isTextOnly
          ? []
          : Array.isArray(rec.options)
            ? rec.options
            : typeof rec.options === 'string'
              ? ((/[\/／|｜\n]/u.test(rec.options)
                  ? rec.options.split(/[\/／|｜\n]/u)
                  : rec.options.split(/[、,，]/u))
                  .map(s => s.trim())
                  .filter(Boolean))
              : [];
        const options = rawOptions
          .map(opt => (typeof opt === 'string' ? opt : opt && typeof opt === 'object' && typeof (opt as Record<string, unknown>).label === 'string' ? (opt as Record<string, unknown>).label as string : ''))
          .filter(Boolean);
        out.push({
          id: typeof rec.id === 'string' && rec.id ? rec.id : `q-${index + 1}`,
          prompt,
          options,
          multi: rec.multi === true || rec.type === 'multi' || rec.type === 'multiple',
          allowOther: rec.allowOther === true,
        });
      });
      if (out.length > 0) return out;
    } catch {
      // ignore non-JSON
    }
  }
  return [];
}

function roleLabel(role: CanvasFormCardRole, isZh: boolean): string {
  if (role === 'trigger') return isZh ? '表单卡 · 入口' : 'Form · Trigger';
  if (role === 'asset') return isZh ? '表单卡 · 素材' : 'Form · Asset';
  if (role === 'approval') return isZh ? '表单卡 · 确认' : 'Form · Confirm';
  if (role === 'condition') return isZh ? '表单卡 · 分流' : 'Form · Branch';
  return isZh ? '表单卡 · 输出' : 'Form · Output';
}

function statusText(status: CanvasFormLiveState['status'], isZh: boolean): string {
  if (status === 'running') return isZh ? '运行中' : 'Running';
  if (status === 'approval') return isZh ? '待你确认' : 'Needs You';
  if (status === 'done') return isZh ? '已完成' : 'Done';
  if (status === 'failed') return isZh ? '失败' : 'Failed';
  if (status === 'stopped') return isZh ? '已停止' : 'Stopped';
  if (status === 'skipped') return isZh ? '已跳过' : 'Skipped';
  return isZh ? '等待中' : 'Ready';
}

export const CanvasFormCard = React.memo(function CanvasFormCard({ data, selected }: NodeProps) {
  const typed = data as CanvasFormCardData;
  const {
    node,
    connectedInputs,
    live,
    onPatchNode,
    onRemove,
    onRunFlow,
    onStopFlow,
    onRetryStep,
    onRetryUpstream,
    onDecideApproval,
    onOpenWorkflowEditor,
  } = typed;
  const locale = useCanvasLocale();
  const isZh = locale !== 'en';
  const status = live?.status ?? 'idle';

  const confirmMode = live?.confirmMode ?? node.confirmMode ?? 'form';
  const formMode = live?.formMode ?? node.formMode ?? 'manual';
  const autoInstruction = live?.autoInstruction ?? node.autoInstruction ?? '';
  const selectMode = live?.selectMode ?? node.selectMode ?? 'single';
  const continueLabel = live?.continueLabel ?? node.continueLabel ?? '';
  const allowRegenerate = live?.allowRegenerate ?? node.allowRegenerate ?? true;
  const feedbackRequired = live?.feedbackRequired ?? node.feedbackRequired ?? false;
  const effectiveDescription = live?.liveDescription || node.description || '';
  const upstreamCandidates = live?.upstreamCandidates ?? [];
  const upstreamNodeIds = live?.upstreamNodeIds ?? [];

  const liveAutoQuestions = React.useMemo(
    () => (node.role === 'approval' ? parseQuestions(live?.output) : []),
    [node.role, live?.output],
  );
  const presetQuestions = React.useMemo(
    () => (node.role === 'approval' ? parseQuestions(live?.liveQuestionsJson, node.questionsJson) : []),
    [node.role, live?.liveQuestionsJson, node.questionsJson],
  );
  const questions = React.useMemo(() => {
    if (node.role !== 'approval' || confirmMode !== 'form') return [];
    if (formMode === 'auto') return liveAutoQuestions;
    return liveAutoQuestions.length > 0 ? liveAutoQuestions : presetQuestions;
  }, [node.role, confirmMode, formMode, liveAutoQuestions, presetQuestions]);

  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [otherDrafts, setOtherDrafts] = React.useState<Record<string, string>>({});
  const [pickedIds, setPickedIds] = React.useState<string[]>([]);
  const [note, setNote] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setAnswers({});
    setOtherDrafts({});
    setPickedIds([]);
    setNote('');
    setSubmitting(false);
  }, [live?.stepId]);

  const activePickedIds = React.useMemo(() => {
    const valid = new Set(upstreamCandidates.map(c => c.id));
    const kept = pickedIds.filter(id => valid.has(id));
    if (kept.length > 0) return kept;
    return selectMode === 'single' && upstreamCandidates[0] ? [upstreamCandidates[0].id] : [];
  }, [pickedIds, selectMode, upstreamCandidates]);

  const toggleCandidate = (id: string) => {
    if (selectMode === 'none' || status !== 'approval') return;
    if (selectMode === 'single') {
      setPickedIds([id]);
      return;
    }
    setPickedIds(prev => {
      const base = prev.length > 0 ? prev : activePickedIds;
      return base.includes(id) ? base.filter(x => x !== id) : [...base, id];
    });
  };

  const canConfirm = React.useMemo(() => {
    if (submitting) return false;
    if (confirmMode === 'select') {
      if (selectMode !== 'none' && upstreamCandidates.length > 0 && activePickedIds.length === 0) return false;
      if (feedbackRequired && !note.trim()) return false;
    }
    return true;
  }, [submitting, confirmMode, selectMode, upstreamCandidates.length, activePickedIds.length, feedbackRequired, note]);

  const handleConfirm = async (approved: boolean) => {
    if (!onDecideApproval || !live?.stepId) return;
    setSubmitting(true);
    try {
      const parts: string[] = [];
      if (confirmMode === 'select') {
        if (selectMode !== 'none' && upstreamCandidates.length > 0) {
          const chosen = upstreamCandidates.filter(c => activePickedIds.includes(c.id));
          if (chosen.length > 0) {
            parts.push(
              isZh
                ? `选用方案：${chosen.map(c => `${c.tag}（${c.title}）`).join('、')}`
                : `Selected: ${chosen.map(c => `${c.tag} (${c.title})`).join(', ')}`,
            );
          }
        } else if (approved) {
          parts.push(isZh ? '验收结果：确认通过' : 'Approved');
        }
        if (note.trim()) parts.push(isZh ? `修改意见：${note.trim()}` : `Feedback: ${note.trim()}`);
      } else {
        for (const q of questions) {
          const rawVal = (answers[q.id] ?? '').trim();
          if (!rawVal) continue;
          const resolved = rawVal
            .split('、')
            .map(token => (token === '__other__' ? `${isZh ? '其他' : 'Other'}（${(otherDrafts[q.id] ?? '').trim() || (isZh ? '未填写' : 'N/A')}）` : token))
            .join('、');
          parts.push(`${q.prompt}：${resolved}`);
        }
        if (note.trim()) parts.push(isZh ? `补充意见：${note.trim()}` : `Note: ${note.trim()}`);
      }
      await Promise.resolve(onDecideApproval(live.stepId, approved, parts.length > 0 ? parts.join('\n') : undefined));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegenerateUpstream = async () => {
    const firstUpstream = upstreamNodeIds[0];
    if (!onRetryUpstream || !firstUpstream) return;
    setSubmitting(true);
    try {
      await Promise.resolve(onRetryUpstream(firstUpstream, note.trim() || undefined));
    } finally {
      setSubmitting(false);
    }
  };

  const showTargetHandle = node.role !== 'trigger' || true;
  const showSourceHandle = node.role !== 'output';

  return (
    <div
      className={styles.card}
      data-role={node.role}
      data-status={status}
      data-selected={selected ? 'true' : undefined}
      data-testid={`canvas-form-card-${node.role}`}
    >
      {showTargetHandle && (
        <Handle
          type="target"
          position={Position.Left}
          id="input"
          style={{ width: 9, height: 9, background: 'var(--text-primary, #111827)', border: '2px solid var(--canvas-surface, #ffffff)' }}
        />
      )}

      <div className={styles.header}>
        <span className={styles.roleIcon}>
          <RoleIcon role={node.role} />
        </span>
        <div className={styles.headerMain}>
          <div className={styles.titleRow}>
            <span className={styles.title} title={node.title}>{node.title}</span>
            <span className={styles.statusPill} data-status={status}>{statusText(status, isZh)}</span>
          </div>
          <span className={styles.roleTag}>{roleLabel(node.role, isZh)}</span>
        </div>
        <div className={`${styles.headerActions} nodrag nopan`}>
          {node.role === 'trigger' && onOpenWorkflowEditor && (
            <button
              type="button"
              className={styles.iconBtn}
              title={isZh ? '去工作流页面编辑' : 'Edit workflow'}
              onClick={e => {
                e.stopPropagation();
                onOpenWorkflowEditor();
              }}
            >
              {isZh ? '去编辑 ↗' : 'Edit ↗'}
            </button>
          )}
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={isZh ? '移除卡片' : 'Remove card'}
            title={isZh ? '移除' : 'Remove'}
            onClick={e => {
              e.stopPropagation();
              onRemove(node.id);
            }}
          >
            ×
          </button>
        </div>
      </div>

      <div className={`${styles.body} nodrag nopan`} onPointerDown={e => e.stopPropagation()}>
        {connectedInputs.length > 0 && (node.role === 'trigger' || node.role === 'asset') && (
          <div className={styles.wiredBox}>
            <span className={styles.wiredLabel}>
              {isZh ? `已接入外部画布卡 (${connectedInputs.length})` : `Connected cards (${connectedInputs.length})`}
            </span>
            <div className={styles.wiredPills}>
              {connectedInputs.map(item => (
                <span key={item.sourceNodeId} className={styles.wiredPill} title={item.label}>
                  <span>↗</span>
                  <span>{item.label}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {(node.role === 'trigger' || node.role === 'asset') && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>
              {node.role === 'trigger'
                ? (isZh ? '本次运行说明' : 'Run Brief')
                : (isZh ? '素材内容（可手填或左侧拉线接入）' : 'Material (type or wire from left)')}
            </span>
            <textarea
              className={styles.textarea}
              value={node.textValue ?? ''}
              placeholder={node.defaultText || (isZh ? '输入内容，或从画布拉线接入卡片…' : 'Type content or wire a canvas card…')}
              onChange={e => onPatchNode(node.id, { textValue: e.target.value })}
            />
          </label>
        )}

        {node.role === 'approval' && (
          <>
            <div className={styles.modeRow}>
              <span className={styles.modeBadge}>
                {confirmMode === 'select'
                  ? (selectMode === 'none'
                      ? (isZh ? '方案验收 · 确认通过' : 'Review · Approve')
                      : selectMode === 'multiple'
                        ? (isZh ? '方案验收 · 多选' : 'Review · Multi-pick')
                        : (isZh ? '方案验收 · 单选' : 'Review · Pick one'))
                  : formMode === 'auto'
                    ? (isZh ? 'AI 实时出题' : 'AI Real-time Form')
                    : (isZh ? '预设表单确认' : 'Preset Form')}
              </span>
            </div>

            {effectiveDescription && <div className={styles.summaryBlock}>{effectiveDescription}</div>}

            {confirmMode === 'form' && formMode === 'auto' && questions.length === 0 && (
              <div className={styles.autoHint} data-running={status === 'running' ? 'true' : undefined}>
                {status === 'running'
                  ? (isZh ? 'AI 正在结合上游刚产出的方案，实时生成确认项…' : 'AI is generating tailored questions from upstream output…')
                  : autoInstruction
                    ? (isZh ? `待上游完成后由 AI 实时出题：${autoInstruction}` : `AI will generate questions: ${autoInstruction}`)
                    : (isZh ? '待上游步骤完成后，AI 将结合方案现场生成确认项，供你拍板' : 'Once upstream finishes, AI will generate tailored choices here')}
              </div>
            )}

            {confirmMode === 'form' && questions.map(q => {
              const selectedList = (answers[q.id] ?? '').split('、').filter(Boolean);
              const interactive = status === 'approval';
              const otherSelected = q.multi ? selectedList.includes('__other__') : answers[q.id] === '__other__';
              return (
                <div key={q.id} className={styles.questionBlock}>
                  <span className={styles.questionTitle}>{q.prompt}</span>
                  {q.options.length > 0 ? (
                    <>
                      <div className={styles.chips}>
                        {q.options.map(opt => {
                          const active = q.multi ? selectedList.includes(opt) : answers[q.id] === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              className={styles.chip}
                              data-active={active ? 'true' : undefined}
                              disabled={!interactive}
                              onClick={() => {
                                if (!interactive) return;
                                if (q.multi) {
                                  const next = active ? selectedList.filter(v => v !== opt) : [...selectedList, opt];
                                  setAnswers(prev => ({ ...prev, [q.id]: next.join('、') }));
                                } else {
                                  setAnswers(prev => ({ ...prev, [q.id]: opt }));
                                }
                              }}
                            >
                              {opt}
                            </button>
                          );
                        })}
                        {q.allowOther && (
                          <button
                            type="button"
                            className={styles.chip}
                            data-active={otherSelected ? 'true' : undefined}
                            disabled={!interactive}
                            onClick={() => {
                              if (!interactive) return;
                              if (q.multi) {
                                const next = otherSelected
                                  ? selectedList.filter(v => v !== '__other__')
                                  : [...selectedList, '__other__'];
                                setAnswers(prev => ({ ...prev, [q.id]: next.join('、') }));
                              } else {
                                setAnswers(prev => ({ ...prev, [q.id]: '__other__' }));
                              }
                            }}
                          >
                            {isZh ? '其他…' : 'Other…'}
                          </button>
                        )}
                      </div>
                      {q.allowOther && otherSelected && interactive && (
                        <input
                          type="text"
                          className={styles.input}
                          value={otherDrafts[q.id] ?? ''}
                          onChange={e => setOtherDrafts(prev => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder={isZh ? '填写你的自定义方向…' : 'Type custom choice…'}
                        />
                      )}
                    </>
                  ) : (
                    <input
                      type="text"
                      className={styles.input}
                      disabled={!interactive}
                      value={answers[q.id] ?? ''}
                      onChange={e => setAnswers(prev => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={interactive ? (isZh ? '输入你的选择或说明…' : 'Type your answer…') : (isZh ? '走到此步时可填写' : 'Editable when reached')}
                    />
                  )}
                </div>
              );
            })}

            {confirmMode === 'select' && (
              upstreamCandidates.length > 0 ? (
                <div className={styles.candidateList}>
                  {upstreamCandidates.map(cand => {
                    const active = selectMode !== 'none' && activePickedIds.includes(cand.id);
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        className={styles.candidateItem}
                        data-active={active ? 'true' : undefined}
                        disabled={status !== 'approval' || selectMode === 'none'}
                        onClick={() => toggleCandidate(cand.id)}
                      >
                        {cand.imageSrc && (
                          <img src={cand.imageSrc} alt={cand.title} className={styles.candidateThumb} />
                        )}
                        <div className={styles.candidateBody}>
                          <div className={styles.candidateTop}>
                            <span className={styles.candidateTag}>{cand.tag}</span>
                            <span className={styles.candidateTitle}>{cand.title}</span>
                          </div>
                          {cand.desc && <span className={styles.candidateDesc}>{cand.desc}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.autoHint}>
                  {isZh
                    ? '待上游生成方案或图片后，可在此直接点选采用或打回重做'
                    : 'Upstream candidates will appear here for selection or regeneration'}
                </div>
              )
            )}

            {status === 'approval' && (
              <input
                type="text"
                className={styles.input}
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder={
                  confirmMode === 'select' && feedbackRequired
                    ? (isZh ? '填写修改或评审意见（必填）…' : 'Feedback note (required)…')
                    : (isZh ? '补充修改意见（可选）…' : 'Optional note…')
                }
              />
            )}
          </>
        )}

        {node.role === 'condition' && (
          <>
            <div className={styles.summaryBlock}>
              {node.description || (isZh ? '根据上游结果自动判断后续走向' : 'Routes flow based on upstream output')}
            </div>
            <div className={styles.branchRow}>
              <span className={styles.branchPill} data-hit={live?.branch === 'yes' ? 'true' : undefined}>
                {isZh ? '分支：是' : 'Yes'}
              </span>
              <span className={styles.branchPill} data-hit={live?.branch === 'no' ? 'true' : undefined}>
                {isZh ? '分支：否' : 'No'}
              </span>
              {live?.branch && live.branch !== 'yes' && live.branch !== 'no' && (
                <span className={styles.branchPill} data-hit="true">{live.branch}</span>
              )}
            </div>
          </>
        )}

        {node.role === 'output' && (
          <div className={styles.summaryBlock}>
            {live?.output?.trim()
              ? live.output.trim().slice(0, 180)
              : node.outputTarget === 'file'
                ? (isZh ? '完成后自动保存到本地文件' : 'Saves result to local file')
                : (node.description || (isZh ? '完成后发送通知并汇总状态' : 'Notifies on completion'))}
          </div>
        )}

        {status === 'failed' && (
          <div className={styles.errorBox}>
            <span>{live?.error || (isZh ? '当前步骤执行失败，可单步重试' : 'Step failed')}</span>
            {live?.stepId && onRetryStep && (
              <button
                type="button"
                className={styles.retryBtn}
                onClick={() => onRetryStep(live.stepId!)}
              >
                {isZh ? '单步重试 ↻' : 'Retry Step ↻'}
              </button>
            )}
          </div>
        )}
      </div>

      {node.role === 'trigger' && (onRunFlow || onStopFlow) && (
        <div className={`${styles.footer} nodrag nopan`} onPointerDown={e => e.stopPropagation()}>
          <button
            type="button"
            className={styles.primaryBtn}
            data-danger={live?.runActive ? 'true' : undefined}
            onClick={() => (live?.runActive ? onStopFlow?.() : onRunFlow?.())}
          >
            {live?.runActive
              ? (isZh ? '停止运行' : 'Stop Flow')
              : status === 'done'
                ? (isZh ? '重新运行整条流程 ▷' : 'Run Again ▷')
                : (isZh ? '运行整条流程 ▷' : 'Run Workflow ▷')}
          </button>
        </div>
      )}

      {node.role === 'approval' && status === 'approval' && live?.stepId && onDecideApproval && (
        <div className={`${styles.footer} nodrag nopan`} onPointerDown={e => e.stopPropagation()}>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={!canConfirm}
            onClick={() => void handleConfirm(true)}
          >
            {confirmMode === 'select'
              ? (continueLabel || (selectMode === 'none' ? (isZh ? '确认通过' : 'Approve') : (isZh ? '采用并继续' : 'Use & Continue')))
              : (isZh ? '确认并继续' : 'Confirm & Continue')}
          </button>
          {allowRegenerate && onRetryUpstream && upstreamNodeIds.length > 0 && (
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={submitting}
              title={isZh ? '打回上一步重新生成' : 'Regenerate upstream step'}
              onClick={() => void handleRegenerateUpstream()}
            >
              {isZh ? '打回重做 ↻' : 'Redo ↻'}
            </button>
          )}
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={submitting}
            onClick={() => void handleConfirm(false)}
          >
            {isZh ? '终止' : 'Stop'}
          </button>
        </div>
      )}

      {showSourceHandle && (
        <Handle
          type="source"
          position={Position.Right}
          id="output"
          style={{ width: 9, height: 9, background: 'var(--text-primary, #111827)', border: '2px solid var(--canvas-surface, #ffffff)' }}
        />
      )}
    </div>
  );
});
