// Multi-language localization bridge for BlockSuite's built-in English UI
// (format bar tooltips, turn-into & highlight dropdowns, slash menu, placeholders,
// and the entire 推演 edgeless bottom dock + sub-menus + zoom/template/selection panels).

type SupportedBlocksuiteLocale = "en" | "zh" | "ja" | "ko";

const LOCALE_STATE_KEY = "__loomBlocksuiteLocaleState";
const PATCHED_TAGS_KEY = "__loomBlocksuiteI18nPatchedTags";

interface LocaleState {
  locale: SupportedBlocksuiteLocale;
  rawLocale: string;
}

function getLocaleState(): LocaleState {
  const g = globalThis as Record<string, unknown>;
  if (!g[LOCALE_STATE_KEY]) {
    const docLang = typeof document !== "undefined" ? document.documentElement.lang : "zh";
    g[LOCALE_STATE_KEY] = {
      locale: normalizeBlocksuiteLocale(docLang || "zh"),
      rawLocale: docLang || "zh",
    } satisfies LocaleState;
  }
  return g[LOCALE_STATE_KEY] as LocaleState;
}

export function normalizeBlocksuiteLocale(raw?: string | null): SupportedBlocksuiteLocale {
  const lower = (raw ?? "").trim().toLowerCase();
  if (!lower || lower.startsWith("zh")) return "zh";
  if (lower.startsWith("ja")) return "ja";
  if (lower.startsWith("ko")) return "ko";
  return "en";
}

const ZH_MAP: Readonly<Record<string, string>> = {
  // Format bar tooltips & actions
  Bold: "加粗",
  Italic: "斜体",
  Underline: "下划线",
  Strike: "删除线",
  Strikethrough: "删除线",
  Code: "行内代码",
  Link: "链接",
  Highlight: "高亮",
  "Turn into": "转换为",
  "Convert to": "转换为",
  "Create Table": "转为表格",
  "Turn into Linked Doc": "转为关联文档",
  "Create Linked Doc": "转为关联文档",
  More: "更多",
  Copy: "复制",
  Duplicate: "创建副本",
  Delete: "删除",
  "Copy link": "复制链接",
  "Edit link": "编辑链接",
  "Remove link": "移除链接",
  Unlink: "取消链接",
  Open: "打开",
  Edit: "编辑",
  Caption: "添加说明",
  Download: "下载",
  Replace: "替换",
  Preview: "预览",
  Add: "添加",

  // Highlight & color panels
  Color: "文字颜色",
  Colors: "颜色",
  Background: "背景高亮",
  Default: "默认",
  "Default Color": "默认颜色",
  "Default Background": "默认背景",
  Custom: "自定义",
  None: "无",
  Red: "红色",
  Orange: "橙色",
  Yellow: "黄色",
  Green: "绿色",
  Blue: "蓝色",
  Purple: "紫色",
  Grey: "灰色",
  Gray: "灰色",
  Teal: "青色",
  "Red Background": "红色背景",
  "Orange Background": "橙色背景",
  "Yellow Background": "黄色背景",
  "Green Background": "绿色背景",
  "Teal Background": "青色背景",
  "Blue Background": "蓝色背景",
  "Purple Background": "紫色背景",
  "Grey Background": "灰色背景",
  "Gray Background": "灰色背景",
  Magenta: "洋红",
  Pink: "粉色",
  Light: "浅色",
  Dark: "深色",

  // Paragraph & block types
  Text: "正文",
  "Text block": "文本块",
  "Heading 1": "一级标题",
  "Heading 2": "二级标题",
  "Heading 3": "三级标题",
  "Heading 4": "四级标题",
  "Heading 5": "五级标题",
  "Heading 6": "六级标题",
  "Other Headings": "更多标题",
  Headings: "标题",
  "Bulleted List": "无序列表",
  "Numbered List": "有序列表",
  "To-do List": "待办清单",
  "Code Block": "代码块",
  Quote: "引用",
  Divider: "分割线",
  "Inline equation": "行内公式",
  Equation: "公式块",
  Callout: "提示框",

  // Slash menu groups & items
  Basic: "基础块",
  "Start typing with plain text.": "普通段落文本",
  "Headings in the largest font.": "大号章节主标题",
  "Headings in the 2nd font size.": "次级小节标题",
  "Headings in the 3rd font size.": "段落子标题",
  "Headings in the 4th font size.": "四级小节标题",
  "Headings in the 5th font size.": "五级小节标题",
  "Headings in the 6th font size.": "六级小节标题",
  "Code snippet with formatting.": "带语法高亮的代码片段",
  "Capture a quote.": "强调说明或摘录内容",
  "Add a blockquote for emphasis.": "强调说明或摘录内容",
  "Create a simple bulleted list.": "创建无序项目列表",
  "Create a bulleted list.": "创建无序项目列表",
  "Create a list with numbering.": "创建有序编号列表",
  "Create a numbered list.": "创建有序编号列表",
  "Track tasks with a to-do list.": "创建可勾选的待办清单",
  "Add tasks to a to-do list.": "创建可勾选的待办清单",
  "A visual divider.": "插入水平分割线",
  "Visually separate content.": "插入水平分割线",
  "Insert an image.": "插入本地或网络图片",
  "Attach a file to document.": "插入文档附件",
  "Create a database table.": "插入数据表格",
  "Create a kanban view.": "插入看板视图",
  "Embed a web page.": "嵌入网页链接卡片",
  "Move the block up.": "将当前块上移",
  "Move the block down.": "将当前块下移",
  "Copy this block.": "复制当前块",
  "Duplicate this block.": "创建当前块副本",
  "Delete this block.": "删除当前块",
  List: "列表",
  Style: "样式",
  Page: "页面",
  "Content & Media": "内容与媒体",
  Date: "日期",
  Actions: "操作",
  Others: "更多工具",
  "New Doc": "新建关联文档",
  "Linked Doc": "关联已有文档",
  "Link to Doc": "关联文档",
  "Start a new document.": "创建并插入新的关联文档",
  "Link to another document.": "引用工作区中的已有文档",
  "Create a equation block.": "插入块级或行内数学公式",
  "Add a bookmark for reference.": "插入网页书签卡片",
  Database: "数据表",
  "Table View": "表格视图",
  "Kanban View": "看板视图",
  "Display items in a table format.": "以多列数据表格展示内容",
  "Visualize data in a dashboard.": "按状态分组展示看板视图",
  "New record": "新建行",
  "New Record": "新建行",
  "Add column": "添加列",
  "Delete Database": "删除表格",
  Properties: "属性",
  Filter: "筛选",
  Sort: "排序",
  Views: "视图",
  "This linked doc is deleted.": "该关联文档不存在或已删除。",
  "Preview of the doc will be displayed here.": "点击卡片即可打开该关联文档。",
  Image: "图片",
  File: "文件",
  Attachment: "附件",
  Table: "表格",
  Kanban: "看板",
  Bookmark: "网页书签",
  Today: "今天",
  Yesterday: "昨天",
  Tomorrow: "明天",
  Now: "当前时间",
  "Move Up": "上移",
  "Move Down": "下移",
  "Shift this line up.": "将当前行上移一行",
  "Shift this line down.": "将当前行下移一行",
  "Copy this line to clipboard.": "复制当前块到剪贴板",
  "Create a duplicate of this line.": "在下方生成当前块的副本",
  "Remove this line permanently.": "删除当前块",
  "Copied to clipboard": "已复制到剪贴板",
  "Copied link to clipboard": "已复制链接到剪贴板",

  // Placeholders
  Untitled: "无标题",
  "Type '/' for commands": "输入「/」唤出命令菜单",
  "Search file or anything...": "搜索模板或内容…",

  // Edgeless whiteboard (推演) bottom dock & secondary sub-toolbars
  Select: "选择",
  Hand: "平移画布",
  Lasso: "套索",
  Free: "自由套索",
  Polygonal: "多边形套索",
  Frame: "分区画框",
  "Add Frame": "添加分区",
  "Frame Order": "分区顺序",
  Connector: "连线",
  Straight: "直线",
  Curve: "曲线",
  Elbowed: "折线",
  Solid: "实线",
  Dash: "虚线",
  Note: "便签笔记",
  "Add Note": "添加便签",
  Pen: "画笔",
  Brush: "画笔",
  Highlighter: "荧光笔",
  Thickness: "粗细",
  Eraser: "橡皮擦",
  Shape: "形状",
  Square: "矩形",
  Rectangle: "矩形",
  "Rounded rectangle": "圆角矩形",
  Ellipse: "椭圆",
  Diamond: "菱形",
  Triangle: "三角形",
  General: "常规风格",
  Scribbled: "手绘风格",
  "Mind Map": "思维导图",
  Mindmap: "思维导图",
  "Mind map": "思维导图",
  "Support import of FreeMind,OPML.": "支持导入 FreeMind / OPML 导图",
  "Edgeless Text": "画布文字",
  Template: "模板",
  Templates: "模板",
  "More tools": "更多工具",
  "More Tools": "更多工具",
  "A visual divider": "视觉分割线",

  // Note menu drag/click insert tooltips
  "Drag/Click to insert Text block": "拖拽或点击插入文本块",
  "Drag/Click to insert Heading 1": "拖拽或点击插入一级标题",
  "Drag/Click to insert Heading 2": "拖拽或点击插入二级标题",
  "Drag/Click to insert Heading 3": "拖拽或点击插入三级标题",
  "Drag/Click to insert Heading 4": "拖拽或点击插入四级标题",
  "Drag/Click to insert Heading 5": "拖拽或点击插入五级标题",
  "Drag/Click to insert Heading 6": "拖拽或点击插入六级标题",
  "Drag/Click to insert Bulleted List": "拖拽或点击插入无序列表",
  "Drag/Click to insert Numbered List": "拖拽或点击插入有序列表",
  "Drag/Click to insert To-do List": "拖拽或点击插入待办清单",
  "Drag/Click to insert Code Block": "拖拽或点击插入代码块",
  "Drag/Click to insert Quote": "拖拽或点击插入引用",

  // Note shadow presets
  "No shadow": "无阴影",
  "Box shadow": "柔和阴影",
  "Sticker shadow": "贴纸阴影",
  "Paper shadow": "纸张阴影",
  "Floation shadow": "悬浮阴影",
  "Film shadow": "胶片阴影",

  // Presentation & zoom controls
  Present: "演示",
  Previous: "上一页",
  Next: "下一页",
  "Enter Full Screen": "全屏演示",
  "Exit Full Screen": "退出全屏",
  Settings: "设置",
  "Playback Settings": "演示设置",
  "Black background": "黑色背景",
  "Hide toolbar": "隐藏工具栏",
  "Zoom in": "放大",
  "Zoom out": "缩小",
  "Fit to screen": "适应画布",
  "Reset zoom": "重置缩放",

  // Canvas element actions
  Undo: "撤销",
  Redo: "重做",
  Group: "编组",
  Ungroup: "取消编组",
  "Bring to Front": "置于顶层",
  "Bring Forward": "上移一层",
  "Send Backward": "下移一层",
  "Send to Back": "置于底层",
  Align: "对齐",
  Left: "左对齐",
  Center: "居中",
  Right: "右对齐",
  Normal: "常规",
  "Align left": "左对齐",
  "Align center": "水平居中",
  "Align right": "右对齐",
  "Align top": "顶部对齐",
  "Align middle": "垂直居中",
  "Align bottom": "底部对齐",
  "Distribute horizontally": "水平等距",
  "Distribute vertically": "垂直等距",
  "Tidy up": "一键整理",
  "Auto-arrange": "自动排列",
  "Insert Image": "插入图片",
  "Insert Link": "插入链接",
  Collapse: "收起",
  Expand: "展开",
  "(Coming soon)": "敬请期待",
};

const JA_MAP: Readonly<Record<string, string>> = {
  Bold: "太字",
  Italic: "斜体",
  Underline: "下線",
  Strike: "取り消し線",
  Strikethrough: "取り消し線",
  Code: "インラインコード",
  Link: "リンク",
  Highlight: "ハイライト",
  "Turn into": "変換",
  "Convert to": "変換",
  "Create Table": "テーブル作成",
  "Turn into Linked Doc": "リンクドキュメントに変換",
  More: "その他",
  Copy: "コピー",
  Duplicate: "複製",
  Delete: "削除",
  Add: "追加",
  Color: "文字色",
  Colors: "色",
  Background: "背景色",
  Default: "デフォルト",
  Custom: "カスタム",
  None: "なし",
  Red: "赤",
  Orange: "オレンジ",
  Yellow: "黄",
  Green: "緑",
  Blue: "青",
  Purple: "紫",
  Grey: "グレー",
  Text: "テキスト",
  "Heading 1": "見出し 1",
  "Heading 2": "見出し 2",
  "Heading 3": "見出し 3",
  "Heading 4": "見出し 4",
  "Heading 5": "見出し 5",
  "Heading 6": "見出し 6",
  "Bulleted List": "箇条書き",
  "Numbered List": "番号付きリスト",
  "To-do List": "チェックリスト",
  "Code Block": "コードブロック",
  Quote: "引用",
  Divider: "区切り線",
  Basic: "基本",
  List: "リスト",
  Style: "スタイル",
  Page: "ページ",
  "Content & Media": "コンテンツとメディア",
  Date: "日付",
  Actions: "操作",
  Others: "その他のツール",
  Image: "画像",
  File: "ファイル",
  Untitled: "無題",
  "Type '/' for commands": "「/」でコマンドを表示",
  "Search file or anything...": "テンプレートを検索…",
  Select: "選択",
  Hand: "移動",
  Lasso: "投げ縄",
  Frame: "フレーム",
  "Frame Order": "フレーム順",
  Connector: "コネクタ",
  Curve: "曲線",
  Elbowed: "折れ線",
  Straight: "直線",
  Note: "ノート",
  Pen: "ペン",
  Brush: "ペン",
  Thickness: "太さ",
  Eraser: "消しゴム",
  Shape: "図形",
  Square: "四角形",
  Rectangle: "四角形",
  "Rounded rectangle": "角丸四角形",
  Ellipse: "楕円",
  Diamond: "ひし形",
  Triangle: "三角形",
  General: "標準",
  Scribbled: "手描き",
  "Mind Map": "マインドマップ",
  "Support import of FreeMind,OPML.": "FreeMind / OPML のインポートに対応",
  "Edgeless Text": "テキスト",
  Template: "テンプレート",
  Templates: "テンプレート",
  "More Tools": "その他のツール",
  "A visual divider": "区切り線",
  Present: "プレゼン",
  Previous: "前へ",
  Next: "次へ",
  "Enter Full Screen": "全画面表示",
  "Exit Full Screen": "全画面終了",
  Settings: "設定",
  "Playback Settings": "再生設定",
  "Black background": "黒背景",
  "Hide toolbar": "ツールバーを隠す",
  "Zoom in": "拡大",
  "Zoom out": "縮小",
  "Fit to screen": "画面に合わせる",
  "No shadow": "影なし",
  "Box shadow": "ボックスシャドウ",
  "Sticker shadow": "ステッカーシャドウ",
  "Paper shadow": "ペーパーシャドウ",
  "Floation shadow": "フローティングシャドウ",
  "Film shadow": "フィルムシャドウ",
};

const KO_MAP: Readonly<Record<string, string>> = {
  Bold: "굵게",
  Italic: "기울임꼴",
  Underline: "밑줄",
  Strike: "취소선",
  Strikethrough: "취소선",
  Code: "인라인 코드",
  Link: "링크",
  Highlight: "하이라이트",
  "Turn into": "전환",
  "Convert to": "전환",
  "Create Table": "표 만들기",
  "Turn into Linked Doc": "연결된 문서로 전환",
  More: "더보기",
  Copy: "복사",
  Duplicate: "복제",
  Delete: "삭제",
  Add: "추가",
  Color: "글자 색",
  Colors: "색상",
  Background: "배경 색",
  Default: "기본",
  Custom: "사용자 지정",
  None: "없음",
  Red: "빨강",
  Orange: "주황",
  Yellow: "노랑",
  Green: "초록",
  Blue: "파랑",
  Purple: "보라",
  Grey: "회색",
  Text: "본문",
  "Heading 1": "제목 1",
  "Heading 2": "제목 2",
  "Heading 3": "제목 3",
  "Heading 4": "제목 4",
  "Heading 5": "제목 5",
  "Heading 6": "제목 6",
  "Bulleted List": "글머리 기호 목록",
  "Numbered List": "번호 매기기 목록",
  "To-do List": "할 일 목록",
  "Code Block": "코드 블록",
  Quote: "인용",
  Divider: "구분선",
  Basic: "기본",
  List: "목록",
  Style: "스타일",
  Page: "페이지",
  "Content & Media": "콘텐츠 및 미디어",
  Date: "날짜",
  Actions: "작업",
  Others: "기타 도구",
  Image: "이미지",
  File: "파일",
  Untitled: "제목 없음",
  "Type '/' for commands": "'/'를 입력해 명령 열기",
  "Search file or anything...": "템플릿 검색…",
  Select: "선택",
  Hand: "이동",
  Lasso: "올가미",
  Frame: "프레임",
  "Frame Order": "프레임 순서",
  Connector: "연결선",
  Curve: "곡선",
  Elbowed: "꺾은선",
  Straight: "직선",
  Note: "노트",
  Pen: "펜",
  Brush: "펜",
  Thickness: "굵기",
  Eraser: "지우개",
  Shape: "도형",
  Square: "사각형",
  Rectangle: "사각형",
  "Rounded rectangle": "둥근 사각형",
  Ellipse: "타원",
  Diamond: "마름모",
  Triangle: "삼각형",
  General: "일반",
  Scribbled: "손그림",
  "Mind Map": "마인드맵",
  "Support import of FreeMind,OPML.": "FreeMind / OPML 가져오기 지원",
  "Edgeless Text": "캔버스 텍스트",
  Template: "템플릿",
  Templates: "템플릿",
  "More Tools": "기타 도구",
  "A visual divider": "구분선",
  Present: "프레젠테이션",
  Previous: "이전",
  Next: "다음",
  "Enter Full Screen": "전체 화면",
  "Exit Full Screen": "전체 화면 종료",
  Settings: "설정",
  "Playback Settings": "재생 설정",
  "Black background": "검은 배경",
  "Hide toolbar": "도구 모음 숨기기",
  "Zoom in": "확대",
  "Zoom out": "축소",
  "Fit to screen": "화면에 맞추기",
  "No shadow": "그림자 없음",
  "Box shadow": "박스 그림자",
  "Sticker shadow": "스티커 그림자",
  "Paper shadow": "종이 그림자",
  "Floation shadow": "플로팅 그림자",
  "Film shadow": "필름 그림자",
};

const DICTIONARIES: Readonly<Record<SupportedBlocksuiteLocale, Readonly<Record<string, string>>>> = {
  en: {},
  zh: ZH_MAP,
  ja: JA_MAP,
  ko: KO_MAP,
};

interface TranslationEntry {
  origin: string;
  translated: string;
}

const originalTextByNode = new WeakMap<Node, TranslationEntry>();
const originalTooltipByEl = new WeakMap<Element, TranslationEntry>();
const originalAriaByEl = new WeakMap<Element, TranslationEntry>();
const originalPlaceholderByEl = new WeakMap<Element, TranslationEntry>();
const originalTitleByEl = new WeakMap<Element, TranslationEntry>();
const translatedElements = new WeakSet<Element>();

export function translateBlocksuiteLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  const locale = getLocaleState().locale;
  if (locale === "en") return raw;
  const dict = DICTIONARIES[locale];
  const direct = dict[trimmed];
  if (direct) {
    return raw.replace(trimmed, direct);
  }
  // Support labels with shortcut suffixes like "Bold (⌘B)"
  const parenMatch = /^(.+?)\s*(\([^)]+\))$/.exec(trimmed);
  if (parenMatch) {
    const base = parenMatch[1]?.trim() ?? "";
    const translatedBase = dict[base];
    if (translatedBase) {
      return `${translatedBase} ${parenMatch[2]}`;
    }
  }
  // Support "Drag/Click to insert <Block>" dynamically
  const insertMatch = /^Drag\/Click to insert\s+(.+)$/.exec(trimmed);
  if (insertMatch) {
    const item = insertMatch[1]?.trim() ?? "";
    const translatedItem = dict[item] ?? item;
    if (locale === "zh") return `拖拽或点击插入${translatedItem}`;
    if (locale === "ja") return `ドラッグ/クリックで${translatedItem}を挿入`;
    if (locale === "ko") return `드래그/클릭하여 ${translatedItem} 삽입`;
  }
  return raw;
}

function isKnownLabel(trimmed: string): boolean {
  if (trimmed in ZH_MAP) return true;
  const parenMatch = /^(.+?)\s*(\([^)]+\))$/.exec(trimmed);
  if (parenMatch && (parenMatch[1]?.trim() ?? "") in ZH_MAP) return true;
  if (/^Drag\/Click to insert\s+(.+)$/.test(trimmed)) return true;
  return false;
}

function translateTextNode(node: Text): void {
  const current = node.nodeValue ?? "";
  if (!current.trim()) return;
  const existing = originalTextByNode.get(node);
  let origin: string;
  if (existing === undefined) {
    if (!isKnownLabel(current.trim())) return;
    origin = current;
  } else if (current === existing.translated) {
    origin = existing.origin;
  } else if (isKnownLabel(current.trim())) {
    origin = current;
  } else {
    originalTextByNode.delete(node);
    return;
  }
  const next = translateBlocksuiteLabel(origin);
  if (next === origin) {
    originalTextByNode.delete(node);
  } else {
    originalTextByNode.set(node, { origin, translated: next });
    if (node.parentElement) translatedElements.add(node.parentElement);
  }
  if (next !== current) {
    node.nodeValue = next;
  }
}

function translateAttr(
  el: Element,
  attr: string,
  store: WeakMap<Element, TranslationEntry>,
): void {
  const val = el.getAttribute(attr);
  if (!val) {
    store.delete(el);
    return;
  }
  const existing = store.get(el);
  let origin: string;
  if (existing === undefined) {
    if (!isKnownLabel(val.trim())) return;
    origin = val;
  } else if (val === existing.translated) {
    origin = existing.origin;
  } else if (isKnownLabel(val.trim())) {
    origin = val;
  } else {
    store.delete(el);
    return;
  }
  const next = translateBlocksuiteLabel(origin);
  if (next === origin) {
    store.delete(el);
  } else {
    store.set(el, { origin, translated: next });
    translatedElements.add(el);
  }
  if (next !== val) el.setAttribute(attr, next);
}

function translateElementUi(el: Element, pierceLocalizedChildren = false): void {
  // Never touch editable document content!
  if (
    el.tagName === "RICH-TEXT" ||
    el.getAttribute("contenteditable") === "true" ||
    el.closest("rich-text") ||
    el.closest("[contenteditable='true']")
  ) {
    return;
  }

  if (getLocaleState().locale !== "en") {
    translatedElements.add(el);
  }

  translateAttr(el, "aria-label", originalAriaByEl);
  translateAttr(el, "placeholder", originalPlaceholderByEl);
  translateAttr(el, "title", originalTitleByEl);

  // Translate `tooltip` property on editor-icon-button / edgeless-tool-icon-button / edgeless-toolbar-button
  const withTooltip = el as Element & { tooltip?: unknown };
  if (typeof withTooltip.tooltip === "string" && withTooltip.tooltip.trim()) {
    const currentTip = withTooltip.tooltip;
    const existingTip = originalTooltipByEl.get(el);
    let origTip: string | undefined;
    if (existingTip === undefined) {
      if (isKnownLabel(currentTip.trim())) {
        origTip = currentTip;
      }
    } else if (currentTip === existingTip.translated) {
      origTip = existingTip.origin;
    } else if (isKnownLabel(currentTip.trim())) {
      origTip = currentTip;
    } else {
      originalTooltipByEl.delete(el);
    }
    if (origTip !== undefined) {
      const nextTip = translateBlocksuiteLabel(origTip);
      if (nextTip === origTip) {
        originalTooltipByEl.delete(el);
      } else {
        originalTooltipByEl.set(el, { origin: origTip, translated: nextTip });
        translatedElements.add(el);
      }
      if (nextTip !== currentTip) {
        withTooltip.tooltip = nextTip;
      }
    }
  }

  const visitChildren = (parent: Node) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) {
        translateTextNode(child as Text);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as Element;
        if (!pierceLocalizedChildren && LOCALIZED_TAG_SET.has(childEl.tagName.toLowerCase())) {
          continue;
        }
        translateElementUi(childEl, pierceLocalizedChildren);
      }
    }
  };

  visitChildren(el);
  if (el.shadowRoot) {
    visitChildren(el.shadowRoot);
  }
}

const LOCALIZED_WIDGET_TAGS = [
  // Shared & Doc UI chrome (never hook affine-paragraph so typing has zero i18n overhead!)
  "editor-icon-button",
  "editor-menu-action",
  "editor-menu-content",
  "editor-menu-button",
  "editor-toolbar",
  "affine-tooltip",
  "affine-format-bar-widget",
  "affine-slash-menu",
  "inner-slash-menu",
  "icon-button",
  // Edgeless bottom dock & buttons
  "edgeless-toolbar-widget",
  "edgeless-tool-icon-button",
  "edgeless-toolbar-button",
  "edgeless-default-tool-button",
  "edgeless-frame-tool-button",
  "edgeless-connector-tool-button",
  "edgeless-link-tool-button",
  "edgeless-note-tool-button",
  "edgeless-note-senior-button",
  "edgeless-brush-tool-button",
  "edgeless-eraser-tool-button",
  "edgeless-shape-tool-button",
  "edgeless-mindmap-tool-button",
  "edgeless-template-button",
  "edgeless-lasso-tool-button",
  "edgeless-present-button",
  // Edgeless secondary sub-menus & panels
  "edgeless-slide-menu",
  "edgeless-connector-menu",
  "edgeless-brush-menu",
  "edgeless-shape-menu",
  "edgeless-note-menu",
  "edgeless-frame-menu",
  "edgeless-mindmap-menu",
  "edgeless-text-menu",
  "edgeless-templates-panel",
  "edgeless-zoom-toolbar",
  "edgeless-frame-order-button",
  "edgeless-frame-order-menu",
  "edgeless-navigator-setting-button",
  "presentation-toolbar",
  "edgeless-note-shadow-panel",
  "edgeless-shape-panel",
  "edgeless-shape-style-panel",
  "edgeless-align-panel",
  "edgeless-font-family-panel",
  "edgeless-font-weight-and-style-panel",
  "edgeless-size-panel",
  "edgeless-scale-panel",
  "affine-edgeless-zoom-toolbar-widget",
  "affine-image-toolbar",
  "embed-card-more-menu",
  "embed-card-style-menu",
  "affine-database",
  "affine-database-header-views",
  "affine-menu",
  "embed-card-create-modal",
  "affine-linked-doc-popover",
  "data-view-header-views",
  "data-view-table-view",
] as const;

const LOCALIZED_TAG_SET: ReadonlySet<string> = new Set(LOCALIZED_WIDGET_TAGS);
const pendingTranslate = new Set<Element>();
let translateScheduled = false;

function enqueueTranslate(el: Element): void {
  if (getLocaleState().locale === "en" && !translatedElements.has(el)) {
    return;
  }
  pendingTranslate.add(el);
  if (translateScheduled) return;
  translateScheduled = true;
  queueMicrotask(() => {
    translateScheduled = false;
    const batch = Array.from(pendingTranslate);
    pendingTranslate.clear();
    for (const target of batch) {
      if (!target.isConnected) continue;
      try {
        translateElementUi(target, false);
      } catch {
        // Never disrupt Lit rendering lifecycle.
      }
    }
  });
}

function getPatchedTagSet(): Set<string> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[PATCHED_TAGS_KEY] instanceof Set)) {
    g[PATCHED_TAGS_KEY] = new Set<string>();
  }
  return g[PATCHED_TAGS_KEY] as Set<string>;
}

export function installBlocksuiteI18n(): void {
  if (typeof customElements === "undefined") return;
  const patched = getPatchedTagSet();

  for (const tag of LOCALIZED_WIDGET_TAGS) {
    if (patched.has(tag)) continue;
    const ctor = customElements.get(tag) as
      | { prototype: { updated?: (changed: Map<PropertyKey, unknown>) => void } }
      | undefined;
    if (!ctor?.prototype) continue;
    patched.add(tag);
    const origUpdated = ctor.prototype.updated;
    ctor.prototype.updated = function (this: Element, changed: Map<PropertyKey, unknown>) {
      origUpdated?.call(this, changed);
      enqueueTranslate(this);
    };
  }
}

export function setBlocksuiteLocale(rawLocale?: string | null): void {
  const state = getLocaleState();
  const next = normalizeBlocksuiteLocale(rawLocale);
  state.rawLocale = rawLocale ?? "zh";
  if (state.locale === next) return;
  state.locale = next;

  if (typeof document === "undefined") return;
  // Re-translate any already-mounted BlockSuite roots & widgets (piercing Shadow DOMs)
  const selector = [".loom-bs-root", ...LOCALIZED_WIDGET_TAGS].join(", ");
  const roots = document.querySelectorAll(selector);
  for (const root of Array.from(roots)) {
    translateElementUi(root, true);
  }
}
