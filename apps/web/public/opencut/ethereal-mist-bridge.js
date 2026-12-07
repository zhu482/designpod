/* Loom Video Editor (OpenCut) — Host Bridge & Bidirectional Runtime Localization */
(function () {
  "use strict";

  const ZH_TO_EN = {
    "WebGPU 硬件加速不可用，当前以兼容渲染模式运行。":
      "WebGPU hardware acceleration unavailable; running compatibility renderer.",
    "关闭": "Close",
    "正在加载视频编辑器...": "Loading video editor...",
    "加载视频编辑器失败": "Failed to load video editor",
    "项目素材": "Project Library",
    "当前项目暂无可引入的媒体素材": "No media in project",
    "点击加入时间轴": "Click to add to timeline",
    "导入中...": "Importing...",
    "已添加到时间轴": "Added to timeline",
    "导入项目素材失败": "Failed to import project media",
    "刷新": "Refresh",
    "已同步画布时间轴改动，并保留文字与特效层":
      "Synced canvas timeline changes while preserving text & effects",
    "已生成新视频卡片到画布": "Saved as new video card on canvas",
    "保存到画布失败": "Save to canvas failed",
    "已取消导出": "Export cancelled",
    "返回画布": "Back to Canvas",
    "保存到画布": "Save to Canvas",
    "已添加到画布": "Added to Canvas",
    "保存中...": "Saving...",
    "保存中": "Saving",
    "快捷键": "Keyboard shortcuts",
    "素材": "Assets",
    "媒体": "Media",
    "音频": "Audio",
    "文字": "Text",
    "贴纸": "Stickers",
    "特效": "Effects",
    "转场": "Transitions",
    "字幕": "Captions",
    "调色": "Adjustment",
    "滤镜": "Filters",
    "设置": "Settings",
    "导入": "Import",
    "搜索...": "Search...",
    "搜索": "Search",
    "搜索中...": "Searching...",
    "最近使用": "Recently used",
    "收藏": "Favorites",
    "查看全部": "See all",
    "清除": "Clear",
    "全部清除": "Clear all",
    "清空输入": "Clear input",
    "网格视图": "Grid view",
    "列表视图": "List view",
    "排序": "Sort",
    "排序方式": "Sort by",
    "升序": "Ascending",
    "降序": "Descending",
    "名称": "Name",
    "时长": "Duration",
    "文件大小": "File size",
    "类型": "Type",
    "添加时间": "Date added",
    "创建时间": "Created",
    "修改时间": "Modified",
    "默认文本": "Default text",
    "添加到时间轴": "Add to timeline",
    "音效": "Sound effects",
    "搜索音效": "Search sound effects",
    "仅显示可商用授权": "Show only commercially licensed",
    "点击任意音效上的爱心图标即可收藏到这里":
      "Click the heart icon on any sound to save it here",
    "暂无收藏的音效": "No saved sounds",
    "未找到相关音效": "No sounds found",
    "正在加载音效...": "Loading sounds...",
    "正在加载已收藏音效...": "Loading saved sounds...",
    "正在加载更多音效...": "Loading more sounds...",
    "未找到贴纸": "No stickers found",
    "贴纸分类": "Sticker categories",
    "全部": "All",
    "添加备注...": "Add a note...",
    "转场功能即将推出...": "Transitions view coming soon...",
    "调色功能即将推出...": "Adjustment view coming soon...",
    "拖放": "Drag and drop",
    "点击上传": "Click to upload",
    "将媒体拖到此处或点击导入": "Drag media here or click to import",
    "暂无媒体文件": "No media files",
    "上传文件": "Upload files",
    "将视频、图片和音频文件拖放到此处":
      "Drag and drop videos, photos, and audio files here",
    "添加文字": "Add text",
    "文字预设": "Text preset",
    "电影字幕": "Cinema Subtitle",
    "醒目大标题": "Hero Title",
    "底部说明条": "Lower Third",
    "文艺宋体": "Editorial Serif",
    "电影感字幕": "Cinema subtitle",
    "人物 / 章节说明": "Speaker / Topic",
    "文艺宋体标题": "Editorial Serif",
    "横屏 16:9": "Landscape 16:9",
    "竖屏 9:16": "Portrait 9:16",
    "方形 1:1": "Square 1:1",
    "标准 4:3": "Classic 4:3",
    "社媒 4:5": "Social 4:5",
    "生成字幕": "Generate captions",
    "选择语言": "Select language",
    "语言": "Language",
    "模型": "Model",
    "正在转录音频...": "Transcribing audio...",
    "转录失败": "Transcription failed",
    "速度最快，精度较低": "Fastest, lower accuracy",
    "速度与精度均衡": "Good balance of speed and accuracy",
    "精度更高，速度较慢": "Higher accuracy, slower",
    "最高精度，需 WebGPU 获得流畅性能":
      "Best accuracy, requires WebGPU for good performance",
    "自动": "Auto",
    "英语": "English",
    "中文": "Chinese",
    "西班牙语": "Spanish",
    "法语": "French",
    "德语": "German",
    "日语": "Japanese",
    "韩语": "Korean",
    "项目信息": "Project info",
    "项目 ID": "Project ID",
    "未找到项目": "Project not found",
    "画面比例": "Aspect ratio",
    "帧率": "Frame rate",
    "选择帧率": "Select a frame rate",
    "画布宽度": "Canvas width",
    "画布高度": "Canvas height",
    "背景": "Background",
    "颜色": "Color",
    "纹理图案": "Pattern craft",
    "极简纹理": "Syntax UI",
    "选择自定义背景色": "Pick a custom background color",
    "恢复默认": "Reset to default",
    "恢复默认颜色": "Reset to default color",
    "自定义": "Custom",
    "辅助线": "Guides",
    "添加辅助线": "Add guide line",
    "网格": "Grid",
    "TikTok 布局": "TikTok Layout",
    "社交媒体安全区": "Social media",
    "预览画布": "Preview canvas",
    "预览": "Preview",
    "适应屏幕": "Fit to screen",
    "全屏": "Fullscreen",
    "退出全屏": "Exit full screen",
    "打开特效": "Open effects",
    "这里空空如也": "It's empty here",
    "点击时间轴上的任意片段即可编辑属性":
      "Click an element on the timeline to edit its properties",
    "变换": "Transform",
    "混合": "Blending",
    "变速": "Speed",
    "蒙版": "Masks",
    "图形": "Graphic",
    "位置": "Position",
    "X 坐标": "Position X",
    "Y 坐标": "Position Y",
    "缩放": "Scale",
    "水平缩放": "Scale X",
    "垂直缩放": "Scale Y",
    "旋转": "Rotation",
    "宽度": "Width",
    "高度": "Height",
    "大小": "Size",
    "不透明度": "Opacity",
    "混合模式": "Blend mode",
    "正常": "Normal",
    "变暗": "Darken",
    "正片叠底": "Multiply",
    "颜色加深": "Color Burn",
    "变亮": "Lighten",
    "滤色": "Screen",
    "颜色减淡": "Color Dodge",
    "叠加": "Overlay",
    "柔光": "Soft Light",
    "强光": "Hard Light",
    "差值": "Difference",
    "排除": "Exclusion",
    "色相": "Hue",
    "饱和度": "Saturation",
    "明度": "Luminosity",
    "线性减淡": "Plus Lighter",
    "音量": "Volume",
    "静音": "Mute",
    "取消静音": "Unmute",
    "保持音高": "Keep pitch",
    "音调": "Pitch",
    "播放速度": "Playback speed",
    "内容": "Content",
    "编辑文字": "Edit text",
    "字体": "Font",
    "字号": "Font size",
    "字形": "Font style",
    "字重": "Font weight",
    "全部字体": "All fonts",
    "我的字体": "My fonts",
    "加载中": "Loading",
    "加载中...": "Loading...",
    "正在加载字体...": "Loading fonts...",
    "未找到字体。": "No fonts found.",
    "粗体": "Bold",
    "斜体": "Italic",
    "下划线": "Underline",
    "删除线": "Strikethrough",
    "对齐方式": "Text align",
    "左对齐": "Left",
    "居中": "Center",
    "右对齐": "Right",
    "字间距": "Letter spacing",
    "行高": "Line height",
    "文本框宽度": "Text width",
    "文本框高度": "Text height",
    "启用文字背景": "Background enabled",
    "背景颜色": "Background color",
    "背景圆角": "Background radius",
    "水平内边距": "Background padding X",
    "垂直内边距": "Background padding Y",
    "背景水平偏移": "Background offset X",
    "背景垂直偏移": "Background offset Y",
    "填充": "Fill",
    "描边": "Stroke",
    "描边对齐": "Stroke align",
    "描边宽度": "Stroke width",
    "描边颜色": "Stroke color",
    "内部": "Inside",
    "外部": "Outside",
    "圆角半径": "Corner radius",
    "圆角": "Radius",
    "边数": "Sides",
    "顶点数": "Points",
    "凹陷深度": "Depth",
    "羽化": "Feather",
    "强度": "Intensity",
    "模糊": "Blur",
    "反转": "Invert",
    "添加蒙版": "Add mask",
    "暂无蒙版": "No masks",
    "添加蒙版以隐藏或显示该图层的局部区域。":
      "Add a mask to hide or reveal parts of this layer.",
    "暂无特效": "No effects",
    "可从左侧素材栏为当前图层添加特效。":
      "Add effects to this layer from the Assets panel.",
    "椭圆": "Ellipse",
    "矩形": "Rectangle",
    "多边形": "Polygon",
    "星形": "Star",
    "三角形": "Triangle",
    "圆形": "Circle",
    "菱形": "Diamond",
    "六边形": "Hexagon",
    "正方形": "Square",
    "心形": "Heart",
    "线性": "Linear",
    "径向": "Radial",
    "钢笔工具": "Pen tool",
    "关键帧": "Keyframes",
    "添加关键帧": "Add keyframe",
    "删除关键帧": "Remove keyframe",
    "时间轴": "Timeline",
    "主场景": "Main scene",
    "场景": "Scenes",
    "新建场景": "New scene",
    "暂无可用场景": "No scenes available",
    "删除场景": "Delete scene",
    "自动吸附": "Auto snapping",
    "切换吸附": "Toggle snapping",
    "波纹编辑": "Ripple editing",
    "切换波纹编辑": "Toggle ripple editing",
    "波纹": "Ripple",
    "播放": "Play",
    "暂停": "Pause",
    "播放 / 暂停": "Play / Pause",
    "停止播放": "Stop playback",
    "拖动播放头": "Drag playhead",
    "时间轴播放头": "Timeline playhead",
    "时间轴标尺": "Timeline ruler",
    "分割": "Split",
    "分割片段": "Split element",
    "向左裁剪": "Split left",
    "向右裁剪": "Split right",
    "复制": "Copy",
    "复制片段": "Duplicate element",
    "删除": "Delete",
    "删除片段": "Delete element",
    "删除轨道": "Delete track",
    "分离音频": "Detach audio",
    "替换媒体": "Replace media",
    "定位媒体": "Reveal media",
    "复制当前帧": "Copy snapshot",
    "保存当前帧": "Save snapshot",
    "贝塞尔曲线编辑器": "Bezier curve editor",
    "曲线": "Curve",
    "曲线预设预览": "Curve preset preview",
    "平滑": "Smooth",
    "缓出": "Ease out",
    "缓入": "Ease in",
    "缓入缓出": "Ease in-out",
    "弹性": "Pop",
    "定格帧（即将推出）": "Freeze frame (coming soon)",
    "拖动调整片段音量": "Drag to adjust clip volume",
    "拖动调整数值": "Drag to adjust value",
    "选择一个关键帧以编辑运动曲线。": "Select a keyframe to edit its curve.",
    "选择关键帧": "Select keyframe",
    "隐藏轨道": "Hide track",
    "显示轨道": "Show track",
    "静音轨道": "Mute track",
    "取消轨道静音": "Unmute track",
    "锁定轨道": "Lock track",
    "解锁轨道": "Unlock track",
    "书签": "Bookmark",
    "添加书签": "Add bookmark",
    "移除书签": "Remove bookmark",
    "放大时间轴": "Zoom in",
    "缩小时间轴": "Zoom out",
    "撤销": "Undo",
    "重做": "Redo",
    "粘贴": "Paste",
    "剪切": "Cut",
    "全选": "Select all",
    "取消选择": "Deselect",
    "导出": "Export",
    "导出视频": "Export video",
    "正在导出视频": "Exporting video",
    "导出中...": "Exporting...",
    "导出片段": "Export clips",
    "导出失败": "Export failed",
    "导出完成": "Export complete",
    "格式": "Format",
    "画质": "Quality",
    "分辨率": "Resolution",
    "MP4 (H.264) - 兼容性更好": "MP4 (H.264) - Better compatibility",
    "WebM (VP9) - 文件更小": "WebM (VP9) - Smaller file size",
    "低 - 体积最小": "Low - Smallest file size",
    "中 - 均衡": "Medium - Balanced",
    "高 - 推荐": "High - Recommended",
    "极高 - 画质最佳（文件较大）": "Very high - Largest file size",
    "导出时包含音频": "Include audio in export",
    "取消": "Cancel",
    "完成": "Done",
    "保存": "Save",
    "已保存": "Saved",
    "重试": "Retry",
    "确认": "Confirm",
    "重置": "Reset",
    "应用": "Apply",
    "重命名": "Rename",
    "重命名项目": "Rename project",
    "新名称": "New name",
    "输入新名称": "Enter a new name",
    "删除项目": "Delete project",
    "警告": "Warning",
    "确认执行此操作吗？": "Are you sure?",
    "前进 1 帧": "Step forward 1 frame",
    "后退 1 帧": "Step backward 1 frame",
    "快进 5 秒": "Jump forward 5 seconds",
    "快退 5 秒": "Jump backward 5 seconds",
    "跳到开头": "Go to start",
    "跳到结尾": "Go to end",
    "在播放头处分割选中片段": "Split selected elements at playhead",
    "在播放头处分割片段": "Split element at playhead",
    "删除选中片段": "Delete selected elements",
    "复制选中片段": "Copy selected elements",
    "粘贴片段": "Paste copied elements",
    "全选所有片段": "Select all elements",
    "取消全选": "Deselect all elements",
    "切换自动吸附": "Toggle auto snapping",
    "切换静音": "Toggle mute",
    "撤销上一步": "Undo last action",
    "重做上一步": "Redo last action",
    "重置缩放": "Reset zoom",
    "时间轴自适应窗口": "Fit timeline to window",
    "在播放头处添加 / 移除书签": "Add/remove bookmark at playhead",
    "跳到上一个关键帧": "Move to previous keyframe",
    "跳到下一个关键帧": "Move to next keyframe",
  };

  const CJK_RE = /[\u4e00-\u9fff]/;

  const DYNAMIC_PATTERNS = [
    [
      /^已选中?\s*(\d+|\$\d+)\s*个元素$/,
      function (_m, count) {
        return count === "1" ? "1 element selected" : count + " elements selected";
      },
    ],
    [
      /^已选中?\s*(\d+|\$\d+)\s*个片段$/,
      function (_m, count) {
        return count === "1" ? "1 clip selected" : count + " clips selected";
      },
    ],
    [
      /^已选中?\s*(\d+|\$\d+)\s*项$/,
      function (_m, count) {
        return count === "1" ? "1 item selected" : count + " items selected";
      },
    ],
    [
      /^(\d+|\$\d+)\s*个片段$/,
      function (_m, count) {
        return count === "1" ? "1 clip" : count + " clips";
      },
    ],
    [
      /^(\d+|\$\d+)\s*个元素$/,
      function (_m, count) {
        return count === "1" ? "1 element" : count + " elements";
      },
    ],
    [
      /^第\s*(\d+|\$\d+)\s*帧$/,
      function (_m, frame) {
        return "Frame " + frame;
      },
    ],
    [
      /^保存中\s*(\d+|\$\d+)%$/,
      function (_m, pct) {
        return "Saving " + pct + "%";
      },
    ],
    [
      /^导出中\s*(\d+|\$\d+)%$/,
      function (_m, pct) {
        return "Exporting... " + pct + "%";
      },
    ],
    [
      /^保存到画布失败[:：]\s*(.+)$/,
      function (_m, reason) {
        return "Save to canvas failed: " + translateText(reason);
      },
    ],
    [
      /^确定要删除[“"](.+?)[”"]吗[？?]?$/,
      function (_m, name) {
        return 'Are you sure you want to delete "' + name + '"?';
      },
    ],
    [
      /^切换到\s*(.+?)(?:\s*(?:标签页|选项卡))?$/,
      function (_m, target) {
        var translatedTarget = translateText(target);
        if (/view$/i.test(translatedTarget)) {
          return "Switch to " + translatedTarget.toLowerCase();
        }
        return "Switch to " + translatedTarget + " tab";
      },
    ],
    [
      /^(\d+(?:\.\d+)?|\$\d+)\s*帧\/秒$/,
      function (_m, fps) {
        return fps + " fps";
      },
    ],
    [
      /^预计文件大小[:：]\s*(.+)$/,
      function (_m, size) {
        return "Estimated file size: " + size;
      },
    ],
    [
      /^预计大小[:：]\s*(.+)$/,
      function (_m, size) {
        return "Estimated size: " + size;
      },
    ],
  ];

  function isZhLocale(locale) {
    return String(locale || "").trim().toLowerCase().indexOf("zh") === 0;
  }

  function translateText(raw) {
    if (typeof raw !== "string" || !raw) return raw;
    if (!CJK_RE.test(raw)) return raw;

    var leadMatch = raw.match(/^\s*/);
    var trailMatch = raw.match(/\s*$/);
    var lead = leadMatch ? leadMatch[0] : "";
    var trail = trailMatch ? trailMatch[0] : "";
    var core = raw.slice(lead.length, raw.length - trail.length);
    if (!core) return raw;

    if (Object.prototype.hasOwnProperty.call(ZH_TO_EN, core)) {
      return lead + ZH_TO_EN[core] + trail;
    }

    for (var i = 0; i < DYNAMIC_PATTERNS.length; i += 1) {
      var rule = DYNAMIC_PATTERNS[i];
      if (rule[0].test(core)) {
        var replaced = core.replace(rule[0], rule[1]);
        return lead + replaced + trail;
      }
    }

    return raw;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      ZH_TO_EN: ZH_TO_EN,
      DYNAMIC_PATTERNS: DYNAMIC_PATTERNS,
      isZhLocale: isZhLocale,
      translateText: translateText,
    };
  }

  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  if (window.parent && window.parent !== window) {
    document.documentElement.classList.add("loom-embedded");
    document.documentElement.dataset.loomEmbedded = "true";
  }

  var TAB_LABELS = {
    media: ["媒体", "素材", "Media"],
    text: ["文字", "Text"],
    captions: ["字幕", "Captions"],
    settings: ["设置", "Settings"],
  };

  function clickAssetsTab(tabKey) {
    var labels = TAB_LABELS[tabKey];
    if (!labels) return false;
    var buttons = document.querySelectorAll("button[aria-label]");
    for (var i = 0; i < buttons.length; i += 1) {
      var label = buttons[i].getAttribute("aria-label") || "";
      for (var j = 0; j < labels.length; j += 1) {
        if (label === labels[j]) {
          buttons[i].click();
          return true;
        }
      }
    }
    return false;
  }

  function resolveInitialLocale() {
    try {
      var params = new URLSearchParams(window.location.search);
      var qLocale = params.get("locale");
      if (qLocale && qLocale.trim()) return qLocale.trim();
    } catch (_err) {
      // Ignore URLSearchParams errors in restricted contexts.
    }
    return "en";
  }

  var activeLocale = resolveInitialLocale();
  var SKIP_TAGS = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "NOSCRIPT"]);
  var TRANSLATABLE_ATTRS = ["title", "aria-label", "placeholder"];

  // WeakMaps preserve original Chinese strings across bidirectional locale switches.
  var originalTextCache = new WeakMap();
  var lastWrittenTextCache = new WeakMap();
  var originalAttrCache = new WeakMap();
  var lastWrittenAttrCache = new WeakMap();

  // Oscillation guard prevents ping-pong loops if another script mutates back in the same window.
  var textFlipState = new WeakMap();
  var attrFlipState = new WeakMap();

  var dirtyNodes = new Set();
  var rafScheduled = false;
  var isApplying = false;
  var observer = null;

  function shouldSkipTextNode(node) {
    var el = node && node.parentElement ? node.parentElement : null;
    while (el) {
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.getAttribute("contenteditable") === "true") return true;
      if (el.hasAttribute("data-no-i18n")) return true;
      el = el.parentElement;
    }
    return false;
  }

  function recordAndCheckOscillation(stateMap, key, attrName, value) {
    var now = Date.now();
    var entry = stateMap.get(key);
    if (attrName) {
      if (!entry) {
        entry = Object.create(null);
        stateMap.set(key, entry);
      }
      var attrEntry = entry[attrName];
      if (!attrEntry || now - attrEntry.ts > 200) {
        entry[attrName] = { value: value, count: 1, ts: now };
        return false;
      }
      if (attrEntry.value === value) {
        attrEntry.count += 1;
        attrEntry.ts = now;
        return attrEntry.count > 3;
      }
      entry[attrName] = { value: value, count: 1, ts: now };
      return false;
    }

    if (!entry || now - entry.ts > 200) {
      stateMap.set(key, { value: value, count: 1, ts: now });
      return false;
    }
    if (entry.value === value) {
      entry.count += 1;
      entry.ts = now;
      return entry.count > 3;
    }
    stateMap.set(key, { value: value, count: 1, ts: now });
    return false;
  }

  function applyToTextNode(node) {
    if (!node || node.nodeType !== 3 || shouldSkipTextNode(node)) return;
    var current = node.nodeValue || "";
    if (!current.trim()) return;

    var lastWritten = lastWrittenTextCache.get(node);
    if (current !== lastWritten) {
      if (CJK_RE.test(current)) {
        originalTextCache.set(node, current);
      } else {
        originalTextCache.delete(node);
      }
    }

    if (isZhLocale(activeLocale)) {
      if (originalTextCache.has(node) && current === lastWritten) {
        var orig = originalTextCache.get(node);
        if (typeof orig === "string" && current !== orig) {
          node.nodeValue = orig;
          lastWrittenTextCache.set(node, orig);
        }
      }
      return;
    }

    var source = originalTextCache.get(node) || current;
    var translated = translateText(source);
    if (translated !== source && current !== translated) {
      if (recordAndCheckOscillation(textFlipState, node, null, translated)) {
        return;
      }
      node.nodeValue = translated;
      lastWrittenTextCache.set(node, translated);
    }
  }

  function applyToElementAttributes(el) {
    if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName)) return;
    if (el.hasAttribute("data-no-i18n")) return;

    var origMap = originalAttrCache.get(el);
    var writtenMap = lastWrittenAttrCache.get(el);

    for (var i = 0; i < TRANSLATABLE_ATTRS.length; i += 1) {
      var attr = TRANSLATABLE_ATTRS[i];
      if (!el.hasAttribute(attr)) continue;
      var current = el.getAttribute(attr) || "";
      if (!current.trim()) continue;

      var lastWritten = writtenMap ? writtenMap[attr] : undefined;
      if (current !== lastWritten) {
        if (CJK_RE.test(current)) {
          if (!origMap) {
            origMap = Object.create(null);
            originalAttrCache.set(el, origMap);
          }
          origMap[attr] = current;
        } else if (origMap && Object.prototype.hasOwnProperty.call(origMap, attr)) {
          delete origMap[attr];
        }
      }

      if (isZhLocale(activeLocale)) {
        if (origMap && Object.prototype.hasOwnProperty.call(origMap, attr) && current === lastWritten) {
          var orig = origMap[attr];
          if (typeof orig === "string" && current !== orig) {
            el.setAttribute(attr, orig);
            if (!writtenMap) {
              writtenMap = Object.create(null);
              lastWrittenAttrCache.set(el, writtenMap);
            }
            writtenMap[attr] = orig;
          }
        }
        continue;
      }

      var source =
        origMap && Object.prototype.hasOwnProperty.call(origMap, attr) ? origMap[attr] : current;
      var translated = translateText(source);
      if (translated !== source && current !== translated) {
        if (recordAndCheckOscillation(attrFlipState, el, attr, translated)) {
          continue;
        }
        el.setAttribute(attr, translated);
        if (!writtenMap) {
          writtenMap = Object.create(null);
          lastWrittenAttrCache.set(el, writtenMap);
        }
        writtenMap[attr] = translated;
      }
    }
  }

  function translateSubtree(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      applyToTextNode(root);
      return;
    }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;

    if (root.nodeType === 1) {
      applyToElementAttributes(root);
      if (SKIP_TAGS.has(root.tagName)) return;
    }

    var walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      null
    );
    var node = walker.nextNode();
    while (node) {
      if (node.nodeType === 3) {
        applyToTextNode(node);
      } else if (node.nodeType === 1) {
        applyToElementAttributes(node);
      }
      node = walker.nextNode();
    }
  }

  function flushDirtyNodes() {
    rafScheduled = false;
    if (dirtyNodes.size === 0) return;

    var nodes = Array.from(dirtyNodes);
    dirtyNodes.clear();

    isApplying = true;
    try {
      for (var i = 0; i < nodes.length; i += 1) {
        translateSubtree(nodes[i]);
      }
    } finally {
      isApplying = false;
    }
  }

  function scheduleFlush() {
    if (rafScheduled) return;
    rafScheduled = true;
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(flushDirtyNodes);
    } else {
      window.setTimeout(flushDirtyNodes, 16);
    }
  }

  function applyLocaleNow() {
    var root = document.body || document.documentElement;
    if (!root) return;
    dirtyNodes.clear();
    isApplying = true;
    try {
      translateSubtree(root);
    } finally {
      isApplying = false;
    }
  }

  function updateLocale(nextLocale) {
    if (typeof nextLocale === "string" && nextLocale.trim()) {
      activeLocale = nextLocale.trim();
    }
    textFlipState = new WeakMap();
    attrFlipState = new WeakMap();
    applyLocaleNow();
  }

  function startObserver() {
    if (observer || typeof MutationObserver === "undefined") return;
    var root = document.body || document.documentElement;
    if (!root) return;

    observer = new MutationObserver(function (mutations) {
      if (isApplying) return;
      for (var i = 0; i < mutations.length; i += 1) {
        var m = mutations[i];
        if (m.type === "characterData" || m.type === "attributes") {
          if (m.target) dirtyNodes.add(m.target);
        } else if (m.type === "childList") {
          for (var j = 0; j < m.addedNodes.length; j += 1) {
            dirtyNodes.add(m.addedNodes[j]);
          }
        }
      }
      if (dirtyNodes.size > 0) {
        scheduleFlush();
      }
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  function bootLocalization() {
    startObserver();
    applyLocaleNow();
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.oc !== "host") return;

    if (data.t === "init") {
      updateLocale(typeof data.locale === "string" && data.locale.trim() ? data.locale : "en");
      return;
    }

    if (data.t === "setLocale") {
      updateLocale(typeof data.locale === "string" && data.locale.trim() ? data.locale : "en");
      return;
    }

    if (data.t === "setAssetsTab" && typeof data.tab === "string") {
      if (!clickAssetsTab(data.tab)) {
        window.setTimeout(function () {
          clickAssetsTab(data.tab);
        }, 180);
      }
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootLocalization, { once: true });
  } else {
    bootLocalization();
  }
})();
