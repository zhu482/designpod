# 内容大纲与页面角色

> 先写大纲，再写页面。大纲是生成阶段的合同：页数、顺序、每页的结论都在这里冻结。

## 1. 每页必填

| 字段 | 说明 |
| :--- | :--- |
| `role` | 页面角色，见第 2 节 |
| `archetype` | 版式原型，见 [archetypes.md](archetypes.md)，必须与角色相容 |
| `rhythm` | `anchor` / `dense` / `breathing` |
| `title` | 本页标题；整套同一种语法 |
| `coreMessage` | 一句话核心结论，听众走出会议室能复述 |
| `items` | 要点列表，每项含短标题与一句说明；数值带单位 |
| `image` | 是否需要配图及一句话画面描述；数据页留空 |

## 2. 页面角色（12 种）

| 角色 | 作用 | 常用原型 |
| :--- | :--- | :--- |
| `cover` | 开场定调，带一个具体钩子 | poster-bleed、mono-statement |
| `agenda` | 导航，3–5 项 | agenda-index |
| `section` | 章节转场，换一次极性或底色 | poster-bleed、mono-statement |
| `statement` | 一句话主张，整套的呼吸页 | mono-statement |
| `breakdown` | 并列拆解，几个要点 | split-asymmetric、ledger、layered-stack、hub-spoke |
| `metrics` | 数字页，用数据说话 | big-number、kpi-band |
| `comparison` | 对比、取舍、前后 | compare-columns、matrix-2x2、ledger |
| `process` | 流程、阶段、路线 | timeline-rail |
| `trend` | 趋势、分布、图表 | chart-focus |
| `case` | 案例、引言、证言 | quote-case、split-asymmetric |
| `image` | 图为主的展示页 | gallery、poster-bleed |
| `closing` | 收束，带真结论或下一步 | closing-action、mono-statement |

## 3. 标题规则

- 整套只用一种语法：**主题词标题**（如「增长来源」）或**结论句标题**（如「复购贡献了六成增长」）。传阅型默认结论句，演讲型默认短主题词或短结论。
- 标题是引入，不是金句；不写「不是 A，而是 B」「真正的…」这类伪洞察。
- 只看标题串起来，就应该能讲完整个故事。

## 4. 内容零编造

- 数字、名称、日期只用用户给的、检索到的、或素材库里的。
- 没有数据时，做结构化拆解（把「上市」拆成时间、融资额、意义），**不补数字**。
- 必须用示意数据时，在页内显式写「示例数据」，并在备注里说明。

## 5. 容量与拆页

- 先数要点，再选容量刚好的原型；原型容量见 [archetypes.md](archetypes.md)。
- 同一页超过本场合的字符上限或内容块上限，**拆成两页**。
- 禁止连续两页使用同一原型；相邻页的重心、疏密、底色至少错开一项。
- 每 5–6 页至少一页呼吸页。

## 6. 文案字数预算（单个文本位，汉字计 1）

| 文本位 | 上限 |
| :--- | :--- |
| 序号 | 6–8 |
| 指标标签 | 8–16 |
| 标语 | 12–14 |
| 展示标题 | 18–36 |
| 卡片小标题 | 18–42 |
| 一句说明 | 36–80 |
| 正文段 | 36–120 |

## 7. 备注

演讲者提示、口播稿、数据出处写进 `data-speaker-notes`，**不上屏**。屏幕上不出现：工程黑话、实验代号、「此处讲 XX」之类的演讲者提示。
