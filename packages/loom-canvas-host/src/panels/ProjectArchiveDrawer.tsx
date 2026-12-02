import { Button, Input, Textarea } from "@loom/components";
import type { LoomProjectMeta, LoomProjectMetaPatchInput } from "@loom/contracts/ipc";
import { Check, Plus, Trash2, X } from "lucide-react";
import React from "react";
import { DELIVERABLE_KIND_LABELS } from "../workspace/project-meta-ui";
import { createReactPanelMount, type LoomPanelMountHandle } from "./shared";

export interface LoomProjectDrawerHostProps {
  open: boolean;
  projectTitle: string;
  meta: LoomProjectMeta;
  readOnly?: boolean | undefined;
  onClose: () => void;
  onPatchMeta: (patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">) => Promise<void>;
  onLocateCard: (cardId: string) => void;
}

export function LoomProjectArchiveDrawer(props: LoomProjectDrawerHostProps) {
  const [goal, setGoal] = React.useState(props.meta.brief.goal);
  const [audience, setAudience] = React.useState(props.meta.brief.audience);
  const [styleNotes, setStyleNotes] = React.useState(props.meta.brief.styleNotes);
  const [targetInput, setTargetInput] = React.useState("");
  const [todoInput, setTodoInput] = React.useState("");
  const [savingBrief, setSavingBrief] = React.useState(false);

  React.useEffect(() => {
    setGoal(props.meta.brief.goal);
    setAudience(props.meta.brief.audience);
    setStyleNotes(props.meta.brief.styleNotes);
  }, [props.meta.brief.audience, props.meta.brief.goal, props.meta.brief.styleNotes]);

  if (!props.open) return null;

  const briefDirty =
    goal.trim() !== props.meta.brief.goal.trim() ||
    audience.trim() !== props.meta.brief.audience.trim() ||
    styleNotes.trim() !== props.meta.brief.styleNotes.trim();

  const saveBrief = async () => {
    if (props.readOnly || savingBrief) return;
    setSavingBrief(true);
    try {
      await props.onPatchMeta({
        brief: {
          goal: goal.trim(),
          audience: audience.trim(),
          styleNotes: styleNotes.trim(),
        },
      });
    } finally {
      setSavingBrief(false);
    }
  };

  const addTargetDeliverable = async () => {
    const clean = targetInput.trim();
    if (!clean || props.readOnly) return;
    setTargetInput("");
    const existing = props.meta.brief.targetDeliverables;
    if (existing.includes(clean)) return;
    await props.onPatchMeta({
      brief: {
        targetDeliverables: [...existing, clean],
      },
    });
  };

  const removeTargetDeliverable = async (label: string) => {
    if (props.readOnly) return;
    await props.onPatchMeta({
      brief: {
        targetDeliverables: props.meta.brief.targetDeliverables.filter((item) => item !== label),
      },
    });
  };

  const addTodo = async () => {
    const clean = todoInput.trim();
    if (!clean || props.readOnly) return;
    setTodoInput("");
    await props.onPatchMeta({ addTodo: { text: clean } });
  };

  const openTodoCount = props.meta.todos.filter((t) => !t.done).length;

  return (
    <div className="loom-project-drawer" role="dialog" aria-label="项目档案">
      <div className="loom-project-drawer-head">
        <div className="loom-project-drawer-head-title">
          <strong className="loom-detail-title">{props.projectTitle} · 项目档案</strong>
          <span style={{ fontSize: "11.5px", color: "var(--loom-muted, #6b7280)" }}>
            与左侧 AI 实时共享项目简报、定稿成果与待办
          </span>
        </div>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="关闭项目档案" onClick={props.onClose}>
          <X size={14} aria-hidden="true" />
        </Button>
      </div>

      <div className="loom-project-drawer-body">
        <section className="loom-drawer-section">
          <div className="loom-drawer-section-head">
            <span className="loom-drawer-section-title">项目简报</span>
            {briefDirty && !props.readOnly ? (
              <Button type="button" variant="primary" size="xs" disabled={savingBrief} onClick={() => void saveBrief()}>
                {savingBrief ? "保存中…" : "保存"}
              </Button>
            ) : null}
          </div>

          <label className="loom-drawer-field">
            <span className="loom-drawer-field-label">核心目标</span>
            <Textarea
              className="loom-drawer-textarea"
              rows={2}
              value={goal}
              disabled={props.readOnly}
              placeholder="这次项目要解决什么问题、达成什么结果？"
              onChange={(e) => setGoal(e.target.value)}
              onBlur={() => {
                if (briefDirty) void saveBrief();
              }}
            />
          </label>

          <div className="loom-drawer-field-row">
            <label className="loom-drawer-field">
              <span className="loom-drawer-field-label">目标受众</span>
              <Input
                value={audience}
                disabled={props.readOnly}
                placeholder="例如：年轻职场用户"
                onChange={(e) => setAudience(e.target.value)}
                onBlur={() => {
                  if (briefDirty) void saveBrief();
                }}
              />
            </label>
            <label className="loom-drawer-field">
              <span className="loom-drawer-field-label">风格与禁忌</span>
              <Input
                value={styleNotes}
                disabled={props.readOnly}
                placeholder="例如：留白清爽、忌重暗黑"
                onChange={(e) => setStyleNotes(e.target.value)}
                onBlur={() => {
                  if (briefDirty) void saveBrief();
                }}
              />
            </label>
          </div>

          <div className="loom-drawer-field">
            <span className="loom-drawer-field-label">
              目标交付规格 ({props.meta.brief.targetDeliverables.length})
            </span>
            <div className="loom-drawer-chip-list">
              {props.meta.brief.targetDeliverables.map((item) => (
                <span key={item} className="loom-drawer-chip">
                  <span>{item}</span>
                  {!props.readOnly ? (
                    <button
                      type="button"
                      className="loom-drawer-chip-del"
                      aria-label={`移除 ${item}`}
                      onClick={() => void removeTargetDeliverable(item)}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
            {!props.readOnly ? (
              <div className="loom-drawer-inline-add">
                <Input
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  placeholder="添加目标交付物（如：主视觉 16:9）"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addTargetDeliverable();
                    }
                  }}
                />
                <Button type="button" variant="outline" size="xs" onClick={() => void addTargetDeliverable()}>
                  <Plus size={13} aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </div>
        </section>

        <section className="loom-drawer-section">
          <div className="loom-drawer-section-head">
            <span className="loom-drawer-section-title">
              已定稿成果 ({props.meta.deliverables.length}
              {props.meta.brief.targetDeliverables.length > 0 ? `/${props.meta.brief.targetDeliverables.length}` : ""})
            </span>
            <span style={{ fontSize: "11px", color: "var(--loom-muted, #6b7280)" }}>右键画布卡片标记</span>
          </div>
          {props.meta.deliverables.length > 0 ? (
            <div className="loom-drawer-list">
              {props.meta.deliverables.map((item) => (
                <div key={item.cardId} className="loom-drawer-deliverable-row">
                  <button
                    type="button"
                    className="loom-drawer-deliverable-main"
                    onClick={() => props.onLocateCard(item.cardId)}
                    title="点击定位到画布卡片"
                  >
                    <span className="loom-drawer-kind-tag">{DELIVERABLE_KIND_LABELS[item.kind] ?? "定稿"}</span>
                    <span className="loom-drawer-deliverable-title">{item.title}</span>
                  </button>
                  {!props.readOnly ? (
                    <button
                      type="button"
                      className="loom-drawer-row-icon-btn"
                      title="取消定稿标记"
                      aria-label={`取消标记 ${item.title}`}
                      onClick={() => void props.onPatchMeta({ removeDeliverableCardId: item.cardId })}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="loom-drawer-empty">
              还没有标记定稿成果。右键画布上的终稿卡片选「★ 标为正式产出」，会同步统计到首页总盘。
            </div>
          )}
        </section>

        <section className="loom-drawer-section">
          <div className="loom-drawer-section-head">
            <span className="loom-drawer-section-title">待办事项 ({openTodoCount})</span>
          </div>
          {props.meta.todos.length > 0 ? (
            <div className="loom-drawer-list">
              {props.meta.todos.map((todo) => (
                <div key={todo.id} className="loom-drawer-todo-row" data-done={todo.done ? "true" : undefined}>
                  <button
                    type="button"
                    className="loom-drawer-todo-check"
                    disabled={props.readOnly}
                    aria-label={todo.done ? "标为未完成" : "标为已完成"}
                    onClick={() => void props.onPatchMeta({ toggleTodoId: todo.id })}
                  >
                    {todo.done ? <Check size={11} aria-hidden="true" /> : null}
                  </button>
                  <span className="loom-drawer-todo-text">{todo.text}</span>
                  {!props.readOnly ? (
                    <button
                      type="button"
                      className="loom-drawer-row-icon-btn"
                      aria-label="删除待办"
                      onClick={() => void props.onPatchMeta({ removeTodoId: todo.id })}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {!props.readOnly ? (
            <div className="loom-drawer-inline-add">
              <Input
                value={todoInput}
                onChange={(e) => setTodoInput(e.target.value)}
                placeholder="新增待办（回车添加）"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addTodo();
                  }
                }}
              />
              <Button type="button" variant="outline" size="xs" onClick={() => void addTodo()}>
                <Plus size={13} aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export function mountLoomProjectDrawer(
  container: HTMLElement,
  initialProps: LoomProjectDrawerHostProps,
): LoomPanelMountHandle<LoomProjectDrawerHostProps> {
  return createReactPanelMount(LoomProjectArchiveDrawer, container, initialProps);
}
