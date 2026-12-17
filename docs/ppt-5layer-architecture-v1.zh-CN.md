# DesignPod 演示文稿（PPT）五层收敛架构规范 v1

> 与 `docs/webpage-5layer-architecture-v1.zh-CN.md` 共享五层心智模型与个人素材/媒体/防回退底座，按固定 `1280×720` 多页画幅特性收束，坚持「按主题真语义寻图 → 看图现提专属规范 MD（零写死预装模板）」。

---

## 一、五层职责与核心模块地图

| 层级 | 核心职责 | 权威实现模块 |
| :--- | :--- | :--- |
| **L1 · 入口与意图路由** | 统一聊天与画布入口；4 类互斥分流（`edit-existing` / `explicit-spec` / `user-reference-image` / `open-text`）；锁明暗极性与语义搜索词；画布过程卡 4 条件白名单 | `packages/loom-engine/src/web-design/deck-entry-router.ts`<br>`packages/adapters/src/runs/tools/run-tools-loom-artifact.ts`<br>`apps/api/src/loom/loom-canvas-artifact-jobs.ts` |
| **L2 · 并行规划与真图提炼** | **轨 A（单次冻结大纲）∥ 轨 B（真实语义捞 2–3 张同主题高分锚点图 → 视觉现提本套专属 `Deck DESIGN.md`）并行汇合**；个人库优先，已绑规范跳过轨 B；无毒色兜底 | `packages/loom-engine/src/inspiration/inspiration-service.ts` (`pickSlidesAnchorSet*`)<br>`packages/adapters/src/runs/tools/loom-design/deck-design-synthesis.ts`<br>`packages/adapters/src/runs/tools/loom-design/presentation-pipeline.ts` |
| **L3 · 骨架直配与单一真源** | 0ms 按页型直配 1 张单页/图表参考图（1,079 单页 + 966 图表，**彻底移除 10 图串行蓝图大模型**）；单一精简工艺真源 `slides-craft-core.md`（~3.8KB）+ 按需挂载 `slides-svg-craft.md`；个人实拍 0ms 预匹配 | `packages/adapters/src/runs/tools/loom-design/presentation-pipeline.ts` (`classifySlideLayoutReference`)<br>`skills/dp-slides-design/references/slides-craft-core.md`<br>`skills/dp-slides-design/references/slides-svg-craft.md` |
| **L4 · 逐页解耦并发精工** | 封面仅等封面 1 张图；无图页 6 并发立刻开写（0ms 等图）；配图页按 `imagePromiseBySlide` 各自就绪即写（**彻底取消 45s 全局等图死锁**）；独立 SVG 精绘限每套 ≤2 页超高复杂架构/组合信息图；彻底移除废弃 `Batch 1/2` 代码 | `packages/adapters/src/runs/tools/loom-design/deck-slide-authoring.ts`<br>`packages/adapters/src/runs/tools/loom-design/artifact-generation-engine.ts` |
| **L5 · 逐页体检与单页隔离修补** | 初版拼装完立刻解锁画布卡片，后台异步跑全页无头渲染体检 + 盲审；按 `slideIndex` 归集缺陷，仅对坏的 1–3 页并发单页重修并原子替换；逐页回归守卫（不丢图、`<svg>` 平衡、不增错），好页字节级零触碰；原生导出 PPTX（含 `<svg>` 解析 `:root` 光栅化）/ PDF | `packages/adapters/src/runs/tools/loom-design/deck-slide-repair.ts`<br>`packages/adapters/src/runs/tools/loom-design/artifact-visual-loop.ts`<br>`packages/loom-engine/src/web-design/deck-audit.ts`<br>`packages/loom-canvas-host/src/presentation/pptx-exporter.ts` |

---

## 二、已彻底清除的历史病灶与死代码
1. **寻图丢词漏洞**：修复 `pickSlidesAnchorSet(Async)` 丢弃 `q` 导致同一流派老抽同一批图的 Bug（实测 5 个不同中文主题 5/5 命中差异化贴题高分锚点，耗时 20–84ms）。
2. **串行叠加浪费**：大纲与规范提炼改为并行；删除 Stage 3A（10 图串行蓝图模型 `planSlideStructureBlueprints`）；取消 45 秒全局等图死锁；普通图表页不再双跑独立 SVG LLM。
3. **毒色与自相矛盾**：清除兜底色板中被自己黑名单禁用的 `#2563EB` 与发蓝深底 `#090D16`；统一 `SKILL.md` / `export-rules.md` / `slides-craft-core.md` 对内联 `<svg>` 与 PPTX 导出的口径；精简 `slides-craft-core.md`（9.7KB → ~3.8KB）。
4. **死代码与入口漂移**：删除 `mergeDeckBatchHtml` / `buildDeckBatch1Prompt` / `buildDeckBatch2Prompt` / `classifyComplexStructureSlide`；补齐画布入口 `personalAssetStore` / `referenceStrategy` / `effectiveMediaTier` / `slides` 与聊天端 100% 对齐。
5. **整套大补丁风险**：多页 PPT 修补从 40KB 全局 `SEARCH/REPLACE` 升级为单页隔离并发重修 + 原子替换 + 逐页独立回滚。
