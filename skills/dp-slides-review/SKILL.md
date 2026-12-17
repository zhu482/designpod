---
name: dp-slides-review
description: Evidence-first review of HTML presentation decks — per-slide rendered DOM QA, screenshot critique and anti-slop gate over every slide, then one merged surgical repair. （演示文稿逐页体检：渲染检测 + 截图评审 + 反 AI 味红线，合并成一轮修补）
---

# DesignPod Slides Review

逐页检查，不抽样。后端已经内置这套体检；手写 deck 或用户要求「看看这套 PPT」时，用同一套标准。

## 工作方式

1. 先读：`loom_canvas_query(action: "get_card")` / `loom_canvas_query(action: "read_file")` 读出 deck 源文件，核对页数、标题、每页的角色与原型。
2. 对**每一页**渲染 1280×720 并截图（演讲型至少逐页看封面、章节页、一个数据页、结尾）。只看代码、不看图，不算评审。
3. 按 [references/deck-review-rubric.md](references/deck-review-rubric.md) 检查。输出按严重度排序：**P0 阻断必修 / P1 明显体验伤 / P2 可选打磨**，并保留 1–2 条「保留项」，修补时不得磨平。
4. 单纯评审只出报告，不改文件；需要修复时，多页 deck 按 L5 **逐页隔离并发返修**（只修有缺陷的 1–4 页，健康页字节级零触碰，且单页独立回滚）；单页或人工零星微调才用局部补丁。最多 2 轮，每轮后重新体检。

## 体检项（后端会逐页执行）

| 码 | 级别 | 含义 |
| :--- | :--- | :--- |
| `deck-overflow` | 错误 | 内容越出 1280×720 或进入页脚以下 |
| `deck-edge-tight` | 警告 | 文字距页边小于 32px，没守住 64px 边距 |
| `deck-text-clipped` | 错误 | 文字被容器裁切（容器溢出隐藏） |
| `deck-text-overlap` | 错误 | 两段文字互相压住 |
| `deck-small-text` | 错误 / 警告 | 字号 <12px 为错误，页脚外 <14px 为警告 |
| `low-contrast-text` | 错误 / 警告 | 对比度 <2.2 为错误，<4.5（大字 <3）为警告 |
| `deck-over-density` | 错误 / 警告 | 可见字符超过场合上限；超过 1.5 倍为错误 |
| `deck-weak-hierarchy` | 警告 | 标题与正文字号比不足 1.4 |
| `deck-hollow-slide` | 警告 | 内容只占画面高度不到一半，且不是锚点页或呼吸页 |
| `deck-empty-slide` | 错误 | 整页没有可见文字和图片 |
| `deck-broken-image` | 错误 | 图片加载失败 |
| `deck-placeholder-text` | 错误 | 残留占位文字 |
| `deck-nested-section` | 错误 | 页内嵌套了 `<section>` |
| `deck-missing-attrs` | 警告 | 缺 `data-slide-title` 或根容器 |
| `deck-adjacent-archetype` | 警告 | 相邻页版式原型相同 |
| `deck-stock-image` | 错误 | 外链占位图 |
| `deck-pill-badges` | 警告 | 成排胶囊标签 |
| `deck-type-scale-drift` | 警告 | 整套反复出现的字号超过 8 档，字号体系发散 |
| `deck-outline-mismatch` | 警告 | 页数、角色或版式原型与大纲不一致 |

## 复核与交付

- 0 个 P0、0 个 P1 视觉伤：直接给 PASS，不要为了修而修。
- 交付时引用 `[卡片标题](canvas:<projectId>/<cardId>)`，写 2–3 行「验了什么、修了什么」。
