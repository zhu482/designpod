# 海报案例库（485 张）

用途：立意阶段的「案例启发」——按手法（device）和主题检索 5–7 张，只借**视觉机制**，不抄品牌、不抄文案。

## 字段
`id, title, brand, year, industry, pattern, awards, source_url, tier, quality, poster_transfer, device, steal_visual_zh, themes_zh, insight, mechanic, why, steal`

## 分级
- **A（275）**：quality ≥ 4 且 poster_transfer ≥ 2，默认只从这里取
- **B（154）**：可用，当 A 里没有对口手法时补充
- **C（56）**：仅作反例或边缘参考

## device 分类
replacement 替换 · figure_ground 正负形 · visual_pun 视觉双关 · scale_distortion 尺度错位 · literalization 字面化 · partial_reveal 局部揭示 · extreme_situation 极端处境 · consequence 后果呈现 · juxtaposition 并置 · subtraction 减法 · medium_interaction 媒介互动 · material_swap 材质替换 · none

## 检索
1. 先按 device 过滤（立意卡里选定的手法），再按 `themes_zh` 与主题做关键词交集；
2. 同一 device 取 tier A，按 quality、poster_transfer 降序，取 5–7 张，且至少 3 个不同 device；
3. 只把 `steal_visual_zh` 和 `mechanic` 喂给立意环节，不要把 `brand` 带进成图提示词。

署名要求见 `NOTICE.md`。
