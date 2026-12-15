---
name: dp-poster-review
description: Lightweight P0 hard-defect sentinel for generated visual images — catches wrong/garbled text, leaked reference objects/logos/faces, or severe visual corruption, and runs at most one anchored repair that keeps the original and connects them on canvas.
---

# DesignPod Poster Review（极简 P0 硬伤哨兵）

出图后只做**客观 P0 硬伤快筛**，**不做主观审美/立意/构图/配色偏好打分**，也不往画布塞质检报告笔记卡。

## 流程
1. 输入：成图、核心必出文案（用户亲口要求的文案 + 主副标题；若走参考图路线，附带母本参考图及节点 3 提取的纯物体/商标禁抄清单用于排查残留）。
2. 只核查 3 类客观 P0 硬伤，见 [references/poster-review-rubric.md](references/poster-review-rubric.md)：
   - **文字硬伤**：核心文案错字、漏字、笔画残缺/粘连/错繁体，或纯图底版里出现文字。
   - **参考图泄漏**：原图商标、Logo、原品牌名、原文字、原人物脸或原主体道具被带进成品。
   - **严重画面崩坏**：大水印、畸形手指/肢体、明显断裂或大面积乱码。
3. 无 P0 硬伤 → 静默放行，零额外卡片。
4. 真有 P0 硬伤 → 基于原图定点修正 1 次：
   - 先做**像素差异校验**：如果修正图与原图几乎无变化，直接丢弃，不向画布塞重复图。
   - 确认修出真实差异且 P0 减少或清零 → 保留原图，在旁边放置「· 修正版」并自动建立 `原图 ──▶ 修正版` 血缘连线。
