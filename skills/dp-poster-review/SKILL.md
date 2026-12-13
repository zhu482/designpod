---
name: dp-poster-review
description: Independent QA for generated posters — a separate vision reviewer scores the image (text accuracy, aesthetics, concept, layout, artifacts) and drives one in-place repair that keeps the original. （海报质检：独立视觉评审，不合格就基于原图修正，原图保留）
---

# DesignPod Poster Review

出图后**必做**，由独立的视觉评审（不是出图的那次调用）完成，和 PPT / 网页质检同一模式：只看成图，按量表打分，出问题清单，再决定是否修。

## 流程
1. 输入：成图、Concept Card（立意、逐字原文、色彩；若走参考图精髓转译路线，一并传入选中的参考母版图与 5 项精髓清单）、用户原始需求。
2. 评审逐项检查，见 [references/poster-review-rubric.md](references/poster-review-rubric.md)，输出 JSON：文字转写、逐字形核对、各维度分数、问题列表（P0 / P1 / P2）。若有参考母版，同时对照核查：是否残留原图商标/文字/人物（有即 P0）、是否退化成廉价淘宝/传单风（有即扣分记 P1）。结论由代码按分数与 P0 判定，不由评审自报：≥80 且无 P0 为 PASS。
3. **文字核对在代码里复核**：把评审读到的文字与逐字原文比对；缺字、错字、多出参考图残留一律记 P0。评审还必须对原文里每个汉字做**字形结构核对**（模型会把写坏的字自动脑补成对的，不能只看转写）。
4. PASS：直接交付，不为修而修。
5. FAIL 时按问题类型分流：
   - 能靠修图解决的（P0 任意维度，加最多 2 条版式 / 质感 / 瑕疵 / 文字类 P1）→ 合并成**一次**定点修正，原图作参考图，提示词写明「保持构图、色彩、主体不变，只改：…」。
   - 只剩立意 / 海报感问题 → **不修图**（改图改不动概念，还会把字形改坏），原图保留，如实告诉用户问题所在，建议重新立意。
6. 修正图**另存新文件**，原图保留；对修正图再质检一次，最多修 1 轮。修正图不比原图好就不展示。仍有 P0：给用户原图并标注问题，建议走纯图底 + 画布叠字。
7. 交付说明写 2–3 行：查了什么、修了什么、哪张是原图。
