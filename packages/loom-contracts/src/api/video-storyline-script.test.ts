import { describe, expect, it } from "vitest";
import {
  parseShotScriptMarkdown,
  serializeStorylineToScriptMarkdown,
} from "./video-storyline-script.js";

describe("video-storyline-script", () => {
  it("parses heading-based Chinese scripts with duration, story, subtitle, and transition", () => {
    const md = `# Aura Pro 12 秒新品发布片

总时长：12.0s · 节奏：120 BPM

## 镜头 01 · 暗调硬件静帧（3.0s）
柔和棚拍侧光扫过洞石底座与哑光黑曜石机身。
旁白：「在最吵的城市里，留出一块绝对安静的声场。」
过渡：随低频鼓点硬切进入降噪曲线界面

## 镜头 02 · -48dB 降噪曲线（3.5s）
画面：绿色扫描线自左向右压平环境噪声波形。
字幕：自适应反相声波，一秒压平 -48 dB 环境喧嚣。
转场：波形归零化作粒子环
`;

    const shots = parseShotScriptMarkdown(md);
    expect(shots).toHaveLength(2);
    expect(shots[0]).toEqual({
      index: 0,
      code: "01",
      beatLabel: "暗调硬件静帧",
      durationSec: 3,
      story: "柔和棚拍侧光扫过洞石底座与哑光黑曜石机身。",
      subtitle: "在最吵的城市里，留出一块绝对安静的声场。",
      nextFlow: "随低频鼓点硬切进入降噪曲线界面",
    });
    expect(shots[1]).toEqual({
      index: 1,
      code: "02",
      beatLabel: "-48dB 降噪曲线",
      durationSec: 3.5,
      story: "绿色扫描线自左向右压平环境噪声波形。",
      subtitle: "自适应反相声波，一秒压平 -48 dB 环境喧嚣。",
      nextFlow: "波形归零化作粒子环",
    });
  });

  it("parses numbered-list scripts and ignores non-shot notes cleanly", () => {
    const md = `# 创意脚本
1. **01 · 开场（2.5s · 图片卡）**
   清晨咖啡馆空镜。
   旁白：第一口清醒。
2. **02 · 收尾（4s）**
   产品定版。
   过渡：淡出黑场
`;
    const shots = parseShotScriptMarkdown(md);
    expect(shots).toHaveLength(2);
    expect(shots[0]?.beatLabel).toBe("开场");
    expect(shots[0]?.durationSec).toBe(2.5);
    expect(shots[0]?.subtitle).toBe("第一口清醒。");
    expect(shots[1]?.nextFlow).toBe("淡出黑场");

    expect(parseShotScriptMarkdown("只是一段普通随笔，没有分镜结构。")).toEqual([]);
  });

  it("round-trips serializeStorylineToScriptMarkdown back through parseShotScriptMarkdown", () => {
    const markdown = serializeStorylineToScriptMarkdown({
      title: "Aura Pro 发布片",
      music: {
        id: "m1",
        name: "Minimal Pulse",
        path: "bgm.mp3",
        mimeType: "audio/mpeg",
        bpm: 120,
        offsetSec: 0,
        volume: 0.85,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
      segments: [
        {
          id: "s1",
          code: "01",
          beatLabel: "开场静物",
          state: "still",
          durationSec: 3,
          story: "暖雾光影扫过黑曜石机身。",
          subtitle: "安静由此开始。",
          nextFlow: "鼓点硬切",
          engine: "ai_video",
          assetRefs: [],
          sourceIn: 0,
          playbackRate: 1,
          volume: 1,
          muted: false,
          activeVersion: 1,
          versions: [],
        },
      ],
    });

    const reparsed = parseShotScriptMarkdown(markdown);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0]).toMatchObject({
      code: "01",
      beatLabel: "开场静物",
      durationSec: 3,
      story: "暖雾光影扫过黑曜石机身。",
      subtitle: "安静由此开始。",
      nextFlow: "鼓点硬切",
    });
  });
});
