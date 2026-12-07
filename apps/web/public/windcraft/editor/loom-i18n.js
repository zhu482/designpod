// Runtime localizer and instant Doop-style hover tooltip controller for Loom's embedded Windcraft editor.
const ZH_EXACT = new Map([
  ["Frames", "画板"],
  ["Layers", "图层"],
  ["Properties", "属性"],
  ["Code", "源码"],
  ["Config", "配置"],
  ["Find", "查找"],
  ["Format", "格式化"],
  ["Copy", "复制"],
  ["Copied", "已复制"],
  ["Copy failed", "复制失败"],
  ["Save", "保存"],
  ["Saving…", "保存中…"],
  ["Saved", "已保存"],
  ["Retry", "重试"],
  ["Fit all", "适应宽度"],
  ["Fit width", "适应宽度"],
  ["Fit", "适应画板"],
  ["+ New frame", "+ 新建画板"],
  ["New frame", "新建画板"],
  ["Opening your design…", "正在打开网页画板…"],
  ["Design", "属性"],
  ["Style", "样式"],
  ["Slide", "演示文稿"],
  ["Arrange", "排列"],
  ["Fit slide", "适应画布"],
  ["Click any text, shape, or card on the slide to format it.", "点选页面元素即可调整样式与排列"],
  ["Free move", "自由移动"],
  ["Layer", "层级"],
  ["Rotation & Flip", "旋转与翻转"],
  ["Choose local image…", "选择本地图片…"],
  ["Classes", "类名"],
  ["Interact", "交互"],
  ["Animate", "动效"],
  ["AI", "AI"],
  ["Position", "位置"],
  ["Layout", "布局"],
  ["Appearance", "外观"],
  ["Typography", "排版"],
  ["Fill", "撑满"],
  ["Stroke", "描边"],
  ["Effects", "效果"],
  ["Border and radius", "边框与圆角"],
  ["Spacing", "间距"],
  ["Size", "尺寸"],
  ["Position offsets", "定位偏移"],
  ["Page", "画板"],
  ["Canvas", "画布"],
  ["Project", "项目"],
  ["Colour", "颜色"],
  ["Show dots on the canvas", "显示画布点阵"],
  ["Zoom to fit all", "缩放适应全部"],
  ["Click a frame to edit it.", "点击页面元素即可编辑。"],
  ["Background", "背景"],
  ["Dot grid", "点阵网格"],
  ["Device", "视口尺寸"],
  ["Desktop", "桌面端"],
  ["Tablet", "平板"],
  ["Phone", "手机端"],
  ["Mobile", "手机端"],
  ["Frame", "画板"],
  ["Name", "名称"],
  ["Version", "版本"],
  ["not saved yet", "尚未保存"],
  ["none", "无"],
  ["Position on the canvas", "画布坐标"],
  ["Zoom to fit", "适应画布"],
  ["Details…", "详情…"],
  ["Details...", "详情…"],
  ["Frame styling", "画板外观"],
  ["Applies to the whole frame (its body), not an element. Click an element to style it.", "作用于整个画板（body），点选具体元素可单独调样式。"],
  ["Leave the height empty and it follows the content.", "高度留空时将自适应内容高度。"],
  ["Click an element in the frame to edit it.", "点选画板内任意元素即可开始编辑。"],
  ["Add to the frame", "插入到画板"],
  ["Custom", "自定义"],
  ["Auto", "自动"],
  ["auto", "自动"],
  ["Loading…", "加载中…"],
  ["Hover", "悬停"],
  ["Focus", "聚焦"],
  ["Active", "按下"],
  ["Selected", "已选中"],
  ["Normal", "默认"],
  ["Default", "默认"],
  ["Content", "内容"],
  ["Rotation", "旋转"],
  ["Tag", "标签"],
  ["Static", "默认"],
  ["Relative", "相对"],
  ["Absolute", "绝对"],
  ["Fixed", "固定"],
  ["Sticky", "吸顶"],
  ["Visible", "可见"],
  ["Hidden (clip)", "隐藏裁剪"],
  ["Scroll when needed", "按需滚动"],
  ["Always scroll", "始终滚动"],
  ["Clip", "裁剪"],
  ["Hug", "贴合"],
  ["Block", "块级"],
  ["Inline block", "行内块"],
  ["Inline", "行内"],
  ["Hidden (none)", "隐藏"],
  ["Width", "宽度"],
  ["Height", "高度"],
  ["Radius", "圆角"],
  ["Opacity", "不透明度"],
  ["Shadow", "阴影"],
  ["Direction", "方向"],
  ["Wrap", "换行"],
  ["Justify", "主轴对齐"],
  ["Align", "交叉对齐"],
  ["Gap", "间距"],
  ["Color", "颜色"],
  ["Weight", "字重"],
  ["Family", "字体"],
  ["Line", "行高"],
  ["Tracking", "字距"],
  ["Cancel", "取消"],
  ["Close", "关闭"],
  ["Section", "区块"],
  ["Container", "容器"],
  ["Columns (2)", "两栏布局"],
  ["Heading", "标题"],
  ["Text", "文本"],
  ["Button", "按钮"],
  ["Image", "图片"],
  ["3D model", "3D 模型"],
  ["3D scroll story", "3D 滚动故事"],
  ["Card", "卡片"],
  ["Input", "输入框"],
  ["Rectangle", "矩形"],
  ["Oval", "圆形"],
  ["Arrow", "箭头"],
  ["Line", "直线"],
  ["Main heading", "主标题"],
  ["Body paragraph", "正文段落"],
  ["Bullet list", "要点列表"],
  ["Local image…", "本地图片…"],
  ["Placeholder image", "占位配图"],
  ["Content card", "内容卡片"],
  ["Metric card", "数据指标卡"],
  ["Two columns", "两栏内容"],
  ["Divider", "分隔线"],
  ["Shape", "图形"],
  ["List", "列表"],
  ["Card / Container", "卡片 / 容器"],
  ["Element code", "元素代码"],
  ["Padding", "内边距"],
  ["Margin", "外边距"],
  ["Border", "边框"],
  ["Corner radius", "圆角"],
  ["Corners", "圆角"],
  ["Transform", "变换"],
  ["Font", "字体"],
  ["Alignment", "对齐"],
  ["Display", "显示方式"],
  ["Overflow", "溢出"],
  ["Clip content", "裁剪内容"],
  ["Fill container", "撑满容器"],
  ["Hug contents", "贴合内容"],
  ["Screen", "断点"],
  ["State", "状态"],
  ["All", "全部"],
  ["Base", "基础"],
  ["Back", "返回"],
  ["Back to all", "返回全部"],
  ["Frame details…", "画板详情…"],
  ["More shapes", "更多图形"],
  ["Untitled frame", "未命名画板"],
  ["Wireframes", "版式线框"],
  ["Pick a layout", "选择版式"],
  ["Motion", "动效"],
  ["Interactions", "交互规则"],
  ["Transitions", "过渡动画"],
  ["Filters", "滤镜"],
  ["Blur", "模糊"],
  ["Blend", "混合模式"],
  ["Cursor", "鼠标指针"],
  ["Drag to resize", "拖拽调整大小"],
  ["Send to AI", "发给 AI"],
  ["Duplicate", "复制副本"],
  ["Move earlier", "上移一层"],
  ["Move later", "下移一层"],
  ["Bring to front", "置于顶层"],
  ["Send to back", "置于底层"],
  ["Free position", "自由定位"],
  ["Back to page flow", "恢复文档流"],
  ["All properties", "全部属性"],
  ["Delete", "删除"],
  ["Group", "编组"],
  ["Ungroup", "取消编组"],
  ["Auto layout", "自动布局"],
  ["Space across", "水平均分"],
  ["Space down", "垂直均分"],
  ["Update from Figma", "从 Figma 更新"],
  ["Update from Figma · new", "从 Figma 更新 · 新版"],
  ["Updating…", "更新中…"],
  ["Spin", "旋转"],
  ["Tilt to pointer", "跟随指针倾斜"],
  ["Float", "悬浮漂浮"],
  ["Slow", "慢"],
  ["Medium", "中"],
  ["Fast", "快"],
  ["Soft", "轻柔"],
  ["Strong", "强烈"],
  ["Small", "小"],
  ["Large", "大"],
  ["Off", "关闭"],
  ["Component details", "组件详情"],
  ["Name and save your component", "命名并保存组件"],
  ["Create component", "创建组件"],
  ["Save details", "保存详情"],
  ["Title", "标题"],
  ["Category", "分类"],
  ["Select a category", "选择分类"],
  ["This is a page", "这是一个页面"],
  ["This is a component", "这是一个组件"],
  ["Description (optional)", "描述（可选）"],
  ["Tags", "标签"],
  ["Tags help you, AI and coding agents find it.", "标签可帮助你、AI 和代码助手更快找到它。"],
  ["Public in the gallery", "在画廊中公开"],
  ["Use as AI reference", "作为 AI 参考"],
  ["AI tools may use this design as a style reference.", "AI 工具可将该设计作为风格参考。"],
  ["Ask AI about this element", "向 AI 提问修改此元素"],
  ["Apply to this element", "应用到此元素"],
  ["Generate with AI", "AI 生成页面"],
  ["Generate", "生成"],
  ["Working...", "处理中…"],
  ["No project", "无项目"],
  ["Elements", "元素"],
  ["Auto-create elements", "自动提取元素"],
  ["Gallery", "画廊"],
  ["Publish all frames", "公开全部画板"],
  ["Flex item", "弹性子项"],
  ["Grid item", "网格子项"],
  ["Grow", "拉伸"],
  ["Shrink", "收缩"],
  ["No frame selected. Click a frame on the canvas, or a frame in the list above, to see its layers.", "当前未选中画板。点击画布或上方列表中的画板查看图层。"],
  ["Click to select. Double-click text to edit it. Alt-drag to place freely. Scroll to pan, Ctrl/Cmd + scroll to zoom.", "单击选中元素 · 双击文本直接改字 · Alt 拖拽自由定位 · 滚轮平移 · Ctrl/Cmd + 滚轮缩放"],
  ["Click to select · Double-click text to edit · Alt+drag to move freely · Ctrl/Cmd + scroll to zoom", "点选对象编辑 · 双击文字直接改字 · Alt+拖拽自由摆放 · Ctrl/Cmd + 滚轮缩放"],
  ["Interact: hover, click, type and scroll as on the device. Press Esc or V to edit again.", "实时交互试玩中：可直接点击、输入、滚动。按 Esc 或 V 返回编辑模式。"],
]);

const ZH_TITLES = new Map([
  ["Layers", "图层面板"],
  ["Properties and layers", "属性面板"],
  ["View and edit the HTML", "查看和编辑源码"],
  ["Preview the frames one at a time, full screen", "全屏预览"],
  ["Insert a block", "插入区块"],
  ["Undo (Ctrl/Cmd+Z)", "撤销 (Ctrl/Cmd+Z)"],
  ["Redo (Ctrl/Cmd+Shift+Z)", "重做 (Ctrl/Cmd+Shift+Z)"],
  ["New frame", "新建画板"],
  ["More shapes", "更多图形"],
  ["Zoom (Shift+1 fit all, Shift+2 fit this design)", "缩放画布 (Shift+1 适应全部, Shift+2 适应当前)"],
  ["Select (V)", "选择 (V)"],
  ["Move (V)", "移动选择 (V)"],
  ["Hand (or hold Space) (H)", "抓手平移 / 按住空格 (H)"],
  ["Interact: use the frame as on the device (hover, click, type, scroll) (P)", "实时交互试玩 (P)"],
  ["Frame (F)", "新建画板 (F)"],
  ["Text (T)", "插入文字 (T)"],
  ["Rectangle (R)", "矩形 (R)"],
  ["Oval (O)", "圆形 (O)"],
  ["Arrow (⇧L)", "箭头 (⇧L)"],
  ["Line (L)", "直线 (L)"],
  ["Button (B)", "插入按钮 (B)"],
  ["Image (I)", "插入图片 (I)"],
  ["Desktop (1280px)", "桌面端 (1280px)"],
  ["Tablet (768px)", "平板 (768px)"],
  ["Mobile (390px)", "手机端 (390px)"],
  ["Fill window", "铺满窗口"],
  ["Back", "返回"],
  ["Open the project board", "打开项目看板"],
  ["Frame details and project", "画板详情与项目"],
  ["Name, category, tags and visibility", "名称、分类、标签与可见性"],
  ["Show the frames of one group", "筛选分组画板"],
  ["Convert this design again from the Figma data kept with it", "使用保存的 Figma 数据重新转换此设计"],
  ["A newer converter is available: convert this design again from its Figma data", "有新版转换器可用：使用保存的 Figma 数据重新转换此设计"],
  ["This script has an error", "此脚本存在错误"],
  ["Go to the line", "跳转到对应行"],
  ["Save (Ctrl/Cmd+S)", "保存 (Ctrl/Cmd+S)"],
  ["Unsaved changes", "有未保存的修改"],
  ["Not saved yet", "尚未保存"],
  ["Saved", "已保存"],
  ["Save failed", "保存失败"],
  ["Drag to resize, double-click to reset", "拖拽调整宽度 · 双击恢复默认"],
  ["Drag to resize", "拖拽调整高度"],
  ["Show properties panel", "显示属性面板"],
  ["Close the code", "关闭源码"],
  ["Copy all the code", "复制全部源码"],
  ["Copy this element's HTML", "复制当前元素 HTML"],
  ["Tidy the indentation (one undo step)", "格式化代码"],
  ["Find and replace (Ctrl/Cmd+F)", "查找与替换"],
  ["Toggle replace", "切换替换"],
  // Floating element toolbar (#ftb)
  ["Font", "字体"],
  ["Size", "字号"],
  ["Text color", "文字颜色"],
  ["Fill color", "背景填充"],
  ["Bold", "加粗"],
  ["Italic", "斜体"],
  ["Underline", "下划线"],
  ["Link", "插入链接"],
  ["Align left", "左对齐"],
  ["Align center", "居中对齐"],
  ["Align right", "右对齐"],
  ["Align justify", "两端对齐"],
  ["Border", "边框设置"],
  ["Corner radius", "圆角设置"],
  ["Padding and margin", "内边距与外边距"],
  ["Layouts and designs for this element", "套用版式与组件"],
  ["More", "更多操作"],
  ["Send to AI to refine", "发给 AI 精修"],
  ["None", "无边框"],
  ["Solid", "实线"],
  ["Dashed", "虚线"],
  ["Dotted", "点线"],
  ["Each side on its own", "分别设置四边"],
  ["Same on all sides", "四边统一设置"],
  ["Each corner on its own", "分别设置四角"],
  ["Box: border, corners and spacing", "盒模型：边框、圆角与间距"],
  ["Border width", "边框宽度"],
  ["Border colour (every side)", "边框颜色（四边）"],
  ["Leave empty to grow with the content", "留空将随内容自适应高度"],
  ["Slow", "慢"],
  ["Medium", "中"],
  ["Fast", "快"],
  ["Soft", "轻柔"],
  ["Strong", "强烈"],
  ["Small", "小"],
  ["Large", "大"],
  ["Off", "关闭"],
  // Inspector layout & position
  ["Block: children stack in the page flow", "块级流式布局（纵向堆叠）"],
  ["Row (flex)", "横向弹性布局（Flex 行）"],
  ["Column (flex)", "纵向弹性布局（Flex 列）"],
  ["Grid", "网格布局（Grid）"],
  ["Align horizontal centres", "水平居中"],
  ["Align top", "顶部对齐"],
  ["Align vertical centres", "垂直居中"],
  ["Align bottom", "底部对齐"],
  ["Stacking order (z-index)", "层级顺序 (z-index)"],
  ["Free position: take it out of the layout (absolute), to place it anywhere", "自由定位（脱离文档流任意摆放）"],
  ["Free position: on (absolute). Click to put it back in the layout", "已开启自由定位（点击恢复文档流）"],
  ["Placed by the layout: give it a position (relative, absolute...) to move it with offsets", "默认文档流，切换定位方式后可调坐标"],
  ["Rotation in degrees", "旋转角度"],
  ["Rotate 90°", "顺时针旋转 90°"],
  ["Flip horizontally", "水平翻转"],
  ["Flip vertically", "垂直翻转"],
  ["Fixed, Hug contents or Fill container", "尺寸模式：固定 / 贴合内容 / 撑满容器"],
  ["Min and max size, space between children", "展开最小/最大尺寸与间距"],
  ["Fewer settings", "收起更多设置"],
  ["Wrap onto more lines", "允许自动换行"],
  ["Wrap: on", "已开启自动换行"],
  ["Space between the children (justify-between)", "两端分散对齐"],
  ["Space between: on", "已开启两端分散对齐"],
  ["Reverse the order (row-reverse / column-reverse)", "反转排列顺序"],
  ["Reversed: on", "已反转排列顺序"],
  ["Gap between children", "子元素间距"],
  ["Gap between columns", "列间距"],
  ["Gap between rows", "行间距"],
  ["What happens to content bigger than the box", "溢出处理方式"],
  ["Grow to fill the free space (grow)", "自动拉升填满剩余空间"],
  ["Grows to fill the free space (grow): click to stop", "已开启自动拉升（点击取消）"],
  ["Shrinks when there is no room (the default): click to keep its size (shrink-0)", "允许压缩（点击固定尺寸）"],
  ["Doesn't shrink (shrink-0): click to let it shrink", "禁止压缩（点击允许压缩）"],
  ["Its starting size along the row or column (flex-basis)", "初始主轴尺寸 (flex-basis)"],
  ["Where it sits across the line, on its own (align-self)", "单独交叉轴对齐 (align-self)"],
  ["Order among its siblings (order-*)", "排序权重 (order)"],
  ["Columns (a number, or a template)", "列数或网格模板"],
  ["Rows (grid-rows-*)", "行数 (grid-rows)"],
  ["Columns it spans (col-span-*)", "跨越列数"],
  ["Rows it spans (row-span-*)", "跨越行数"],
  ["One value across and one down", "水平与垂直间距"],
  ["The sides differ", "四边数值不同"],
  // Inspector element bar, states, style sections, and layers
  ["Move earlier (before the previous sibling)", "向前移动一层"],
  ["Move later (after the next sibling)", "向后移动一层"],
  ["Duplicate (Ctrl/Cmd+D)", "复制元素 (Ctrl/Cmd+D)"],
  ["Delete (Del)", "删除元素 (Delete)"],
  ["Change the tag (only tags that stay valid here are listed)", "切换 HTML 标签"],
  ["This tag can't change here", "当前位置不可改标签"],
  ["More states (disabled, first, dark, group-hover…)", "更多状态（禁用/深色/悬停等）"],
  ["Pick a colour", "拾取颜色"],
  ["Add a background", "添加背景"],
  ["Add a border, outline or ring", "添加边框或描边"],
  ["Add an effect", "添加阴影或滤镜"],
  ["Add a setting", "添加更多属性"],
  ["Add an interaction: when this is clicked, hovered or shown, do something to another element", "添加交互规则"],
  ["Set up tabs or a modal in one go", "一键配置标签页或弹窗"],
  ["Set this element's text style (its children inherit it)", "设置当前元素文本样式"],
  ["Fewer text settings", "收起更多文本设置"],
  ["Decoration, case, italic, wrapping, line clamp, truncate", "下划线、大小写、斜体、换行与截断"],
  ["Weight", "字重"],
  ["Font size (px, or text-sm, 2xl...)", "字号"],
  ["Line height", "行高"],
  ["Letter spacing", "字距"],
  ["Background colour", "背景色"],
  ["Gradient direction (bg-gradient-to-*)", "渐变方向"],
  ["A ring around the element (ring-*)", "外轮廓光环 (ring)"],
  ["Line style", "线条样式"],
  ["Blur the element (blur-*)", "元素模糊"],
  ["Blur what is behind it (backdrop-blur-*)", "背景毛玻璃模糊"],
  ["Brightness % (brightness-*)", "亮度百分比"],
  ["Grayscale (grayscale)", "灰度滤镜"],
  ["Blend mode", "混合模式"],
  ["Cursor and pointer", "鼠标指针样式"],
  ["Cut long text off with … (truncate)", "单行省略截断"],
  ["Show at most this many lines (line-clamp-*)", "最多显示行数"],
  ["Remove", "移除"],
  ["Close", "关闭"],
  ["Show (Ctrl/Cmd+Shift+H)", "显示图层 (Ctrl/Cmd+Shift+H)"],
  ["Hide (Ctrl/Cmd+Shift+H)", "隐藏图层 (Ctrl/Cmd+Shift+H)"],
  ["Lock (Ctrl/Cmd+Shift+L)", "锁定图层 (Ctrl/Cmd+Shift+L)"],
  ["Unlock (Ctrl/Cmd+Shift+L)", "解锁图层 (Ctrl/Cmd+Shift+L)"],
  ["Double-click to rename", "双击重命名"],
  ["Frame details: name, category, tags, visibility", "画板详情：名称、分类、标签、可见性"],
  ["Delete this frame", "删除此画板"],
  // Nine-dot alignment titles
  ["Top left", "左上对齐"],
  ["Top centre", "顶居中对齐"],
  ["Top right", "右上对齐"],
  ["Middle left", "左中对齐"],
  ["Middle centre", "正中对齐"],
  ["Middle right", "右中对齐"],
  ["Bottom left", "左下对齐"],
  ["Bottom centre", "底居中对齐"],
  ["Bottom right", "右下对齐"],
  // Other quick shortcuts
  ["Ctrl/Cmd+G", "编组 (Ctrl/Cmd+G)"],
  ["Ctrl/Cmd+Shift+G", "取消编组 (Ctrl/Cmd+Shift+G)"],
  ["Shift+A: line them up in a row or column with even spacing", "自动布局：均匀排列子元素 (Shift+A)"],
]);

const ZH_ATTRS = new Map([
  ["Viewport presets", "视口预设"],
  ["Design canvas", "设计画布"],
  ["Show properties panel", "显示属性面板"],
  ["Close the code", "关闭源码"],
  ["Gradient hero section", "渐变首屏区块"],
  ["What it is and when to use it", "说明它是什么以及何时使用"],
  ["hero, dark, saas (comma separated)", "hero, dark, saas（逗号分隔）"],
  ["e.g. make this a dark card with a larger title", "例如：改成深色卡片并放大标题"],
  ["e.g. a pricing section with three tiers and a highlighted middle plan", "例如：三栏定价区块，中间套餐高亮"],
  ["Search animations", "搜索动效"],
  ["Frame name", "画板名称"],
  ["Hex colour", "十六进制颜色"],
  ["Config files", "配置文件"],
  ["Config file", "配置文件"],
  ["Checks", "检查结果"],
  ["Groups", "分组"],
  ["Animations", "动效"],
  ["Preview and settings", "预览与设置"],
  ["Free 3D models", "免费 3D 模型"],
  ["Prototype", "原型预览"],
  ["Close preview", "关闭预览"],
  ["Previous frame", "上一画板"],
  ["Next frame", "下一画板"],
  ["Minimize the toolbar", "收起工具栏"],
  ["Show the toolbar", "展开工具栏"],
  ["Saving", "保存中"],
  ["Replace", "替换"],
  ["class name", "类名"],
  ["Paste an image address…", "粘贴图片地址…"],
  ["Add a class…", "添加类名…"],
  ["Add classes (hover:bg-red-500)…", "添加类名 (如 hover:bg-red-500)…"],
  ["Type here", "在此输入"],
]);

const FIELD_PREFIXES = [
  ["left", "左偏移 (left)"],
  ["top", "上偏移 (top)"],
  ["right", "右偏移 (right)"],
  ["bottom", "下偏移 (bottom)"],
  ["padding-left", "左内边距"],
  ["padding-right", "右内边距"],
  ["padding-top", "上内边距"],
  ["padding-bottom", "下内边距"],
  ["margin-left", "左外边距"],
  ["margin-right", "右外边距"],
  ["margin-top", "上外边距"],
  ["margin-bottom", "下外边距"],
  ["min-width", "最小宽度"],
  ["max-width", "最大宽度"],
  ["min-height", "最小高度"],
  ["max-height", "最大高度"],
  ["display", "显示方式"],
  ["position", "定位方式"],
  ["opacity", "不透明度"],
  ["border-radius", "圆角"],
  ["box-shadow", "阴影"],
  ["z-index", "层级顺序 (z-index)"],
  ["overflow", "溢出处理"],
];

const CJK_RE = /[\u4e00-\u9fff]/;

const EN_EXACT = new Map([
  ["图层结构", "Layers"],
  ["图层", "Layers"],
  ["属性", "Properties"],
  ["画板", "Frame"],
  ["适应宽度", "Fit width"],
  ["默认", "Default"],
  ["边框", "Border"],
  ["圆角", "Corner radius"],
  ["颜色", "Color"],
  ["间距", "Gap"],
  ["直线", "Line"],
  ["字体", "Font"],
  ["文本", "Text"],
  ["样式", "Style"],
  ["发给 AI", "Send to AI"],
  ["复制副本", "Duplicate"],
  ["上移一层", "Move earlier"],
  ["下移一层", "Move later"],
  ["置于顶层", "Bring to front"],
  ["置于底层", "Send to back"],
  ["自由定位", "Free position"],
  ["恢复文档流", "Back to page flow"],
  ["编组", "Group"],
  ["取消编组", "Ungroup"],
  ["全部属性", "All properties"],
  ["删除", "Delete"],
]);
for (const [en, zh] of ZH_EXACT) {
  if (!EN_EXACT.has(zh)) EN_EXACT.set(zh, en);
}

const EN_TITLES = new Map([
  ["发给 AI 精修", "Send to AI to refine"],
]);
for (const [en, zh] of ZH_TITLES) {
  if (!EN_TITLES.has(zh)) EN_TITLES.set(zh, en);
}

const EN_ATTRS = new Map();
for (const [en, zh] of [...ZH_EXACT, ...ZH_TITLES, ...ZH_ATTRS]) {
  if (!EN_ATTRS.has(zh)) EN_ATTRS.set(zh, en);
}

let activeLocale = "en";
let observer = null;
let rafScheduled = false;
const TEXT_ORIG = new WeakMap();
const ATTR_ORIG = {
  placeholder: new WeakMap(),
  "aria-label": new WeakMap(),
};

export function getLoomLocale() {
  return activeLocale;
}

export function isLoomZh(locale = activeLocale) {
  return String(locale || "en").toLowerCase().startsWith("zh");
}

export function loomT(zh, en) {
  return isLoomZh() ? zh : en;
}

function translateTextToZh(text) {
  const exact = ZH_EXACT.get(text);
  if (exact) return exact;
  if (CJK_RE.test(text)) return text;
  if (text.startsWith("Inside this ")) {
    return `插入 ${text.slice("Inside this ".length)} 内`;
  }
  if (text.startsWith("Add to this ")) {
    return `添加到 ${text.slice("Add to this ".length)}`;
  }
  const selMatch = /^(\d+) selected$/.exec(text);
  if (selMatch) return `已选 ${selMatch[1]} 项`;
  const savedVMatch = /^Saved as v(\d+)$/.exec(text);
  if (savedVMatch) return `已保存为 v${savedVMatch[1]}`;
  const savedDesignsMatch = /^Saved (\d+) designs$/.exec(text);
  if (savedDesignsMatch) return `已保存 ${savedDesignsMatch[1]} 个设计`;
  return text;
}

function translateTextToEn(text) {
  if (!CJK_RE.test(text)) return text;
  const exact = EN_EXACT.get(text);
  if (exact) return exact;
  const insideMatch = /^插入 (.+) 内$/.exec(text);
  if (insideMatch) return `Inside this ${insideMatch[1]}`;
  const addMatch = /^添加到 (.+)$/.exec(text);
  if (addMatch) return `Add to this ${addMatch[1]}`;
  const selMatch = /^已选 (\d+) 项$/.exec(text);
  if (selMatch) return `${selMatch[1]} selected`;
  const savedVMatch = /^已保存为 v(\d+)$/.exec(text);
  if (savedVMatch) return `Saved as v${savedVMatch[1]}`;
  const savedDesignsMatch = /^已保存 (\d+) 个设计$/.exec(text);
  if (savedDesignsMatch) return `Saved ${savedDesignsMatch[1]} designs`;
  return text;
}

function translateTitle(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (!isLoomZh()) {
    if (!CJK_RE.test(text)) return text;
    return EN_TITLES.get(text) || EN_EXACT.get(text) || translateTextToEn(text);
  }

  if (CJK_RE.test(text)) return text;
  const exact = ZH_TITLES.get(text) || ZH_EXACT.get(text);
  if (exact) return exact;

  const savedVMatch = /^Saved as v(\d+)$/.exec(text);
  if (savedVMatch) return `已保存为 v${savedVMatch[1]}`;
  const savedDesignsMatch = /^Saved (\d+) designs$/.exec(text);
  if (savedDesignsMatch) return `已保存 ${savedDesignsMatch[1]} 个设计`;

  const layoutSuffix = " (set by the parent's layout)";
  if (text.endsWith(layoutSuffix)) {
    const base = text.slice(0, -layoutSuffix.length).trim();
    return `${ZH_TITLES.get(base) || base}（由父级布局控制）`;
  }

  if (text.startsWith("Ratio locked")) return "已锁定宽高比（点击解锁）";
  if (text === "Lock aspect ratio") return "锁定宽高比";
  if (text.startsWith("width:")) return "宽度（固定 / 贴合 / 撑满）";
  if (text.startsWith("height:")) return "高度（固定 / 贴合 / 撑满）";
  if (text.startsWith("font-family:")) return `字体：${text.slice("font-family:".length).trim()}`;
  if (text.startsWith("A picture behind the content (background-image)")) return "背景图片";

  for (const [prefix, zh] of FIELD_PREFIXES) {
    if (text === prefix || text.startsWith(`${prefix} ·`) || text.startsWith(`${prefix} (`)) {
      return zh;
    }
  }

  if (text.startsWith("Remove ")) {
    const rest = text.slice("Remove ".length).trim();
    return `移除${ZH_EXACT.get(rest) || rest}`;
  }

  return text;
}

function translateAttrToZh(text) {
  if (CJK_RE.test(text)) return text;
  return ZH_ATTRS.get(text) || ZH_EXACT.get(text) || ZH_TITLES.get(text) || translateTextToZh(text);
}

function translateAttrToEn(text) {
  if (!CJK_RE.test(text)) return text;
  return EN_ATTRS.get(text) || EN_EXACT.get(text) || EN_TITLES.get(text) || translateTextToEn(text);
}

function translateAttr(el, attr) {
  if (!(el instanceof Element) || !el.hasAttribute(attr)) return;
  if (el.closest(".cm-content, #codeConfig, pre, code, .elcode")) return;
  const raw = el.getAttribute(attr) || "";
  const trimmed = raw.trim();
  if (!trimmed) return;
  const store = ATTR_ORIG[attr];
  let rec = store.get(el);
  if (!rec || trimmed !== rec.lastSet) {
    rec = { orig: trimmed, lastSet: trimmed };
    store.set(el, rec);
  }
  const target = isLoomZh() ? translateAttrToZh(rec.orig) : translateAttrToEn(rec.orig);
  if (target && target !== trimmed) {
    rec.lastSet = target;
    el.setAttribute(attr, target);
  } else {
    rec.lastSet = trimmed;
  }
}

// ── Doop-style instant hover tooltip ──────────────────────────────────────────
let tipEl = null;
let tipReady = false;
let activeTarget = null;
let showTimer = 0;
let lastHideAt = 0;

function ensureTipEl() {
  if (tipEl && tipEl.isConnected) return tipEl;
  tipEl = document.createElement("div");
  tipEl.id = "loomTip";
  tipEl.setAttribute("role", "tooltip");
  tipEl.setAttribute("aria-hidden", "true");
  document.body.appendChild(tipEl);
  return tipEl;
}

function claimTitle(el) {
  if (!(el instanceof Element)) return "";
  if (el.hasAttribute("title")) {
    const raw = el.getAttribute("title") || "";
    if (raw) {
      el.dataset.loomTipSrc = raw;
    } else {
      delete el.dataset.loomTipSrc;
    }
    el.removeAttribute("title");
  }
  const src = el.dataset.loomTipSrc || "";
  if (!src) {
    delete el.dataset.loomTip;
    return "";
  }
  const translated = translateTitle(src);
  if (translated) {
    el.dataset.loomTip = translated;
  } else {
    delete el.dataset.loomTip;
  }
  return el.dataset.loomTip || "";
}

function positionTip(target) {
  if (!tipEl || !target.isConnected) return;
  const r = target.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return;
  const tr = tipEl.getBoundingClientRect();
  const gap = 7;
  let top = r.top - tr.height - gap;
  if (top < 8) top = r.bottom + gap;
  if (top + tr.height > window.innerHeight - 8) {
    top = Math.max(8, window.innerHeight - tr.height - 8);
  }
  let left = r.left + r.width / 2 - tr.width / 2;
  left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, left));
  tipEl.style.left = `${Math.round(left)}px`;
  tipEl.style.top = `${Math.round(top)}px`;
}

function hideTip() {
  if (showTimer) {
    clearTimeout(showTimer);
    showTimer = 0;
  }
  if (tipEl && tipEl.classList.contains("is-visible")) {
    tipEl.classList.remove("is-visible");
    tipEl.setAttribute("aria-hidden", "true");
    lastHideAt = Date.now();
  }
  activeTarget = null;
}

function showTipFor(target) {
  const text = claimTitle(target);
  if (!text || !target.isConnected) return hideTip();
  const el = ensureTipEl();
  el.textContent = text;
  el.style.left = "-9999px";
  el.style.top = "-9999px";
  el.classList.add("is-visible");
  el.setAttribute("aria-hidden", "false");
  positionTip(target);
}

function initLoomTooltip() {
  if (tipReady || typeof document === "undefined") return;
  tipReady = true;

  document.addEventListener(
    "pointerover",
    (e) => {
      if (!(e.target instanceof Element)) return;
      const target = e.target.closest("[data-loom-tip], [data-loom-tip-src], [title]");
      if (!target || target.closest("#canvas > iframe")) {
        if (activeTarget) hideTip();
        return;
      }
      if (target === activeTarget) return;
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = 0;
      }
      activeTarget = target;
      const text = claimTitle(target);
      if (!text) {
        hideTip();
        return;
      }
      const warm = Date.now() - lastHideAt < 320 || (tipEl && tipEl.classList.contains("is-visible"));
      if (warm) {
        showTipFor(target);
      } else {
        showTimer = window.setTimeout(() => {
          showTimer = 0;
          if (activeTarget === target) showTipFor(target);
        }, 260);
      }
    },
    true,
  );

  document.addEventListener(
    "pointerout",
    (e) => {
      if (!activeTarget) return;
      const next = e.relatedTarget instanceof Element ? e.relatedTarget.closest("[data-loom-tip], [data-loom-tip-src], [title]") : null;
      if (next === activeTarget) return;
      if (!next) hideTip();
    },
    true,
  );

  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("wheel", hideTip, { capture: true, passive: true });
  document.addEventListener("scroll", hideTip, { capture: true, passive: true });
  document.addEventListener("keydown", hideTip, true);
  window.addEventListener("blur", hideTip);
}

function translateSubtree(root) {
  if (!root || typeof document === "undefined") return;
  const zh = isLoomZh();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent || parent.closest("#codeMount, #codeConfig, #saveState, pre, code, textarea, .elcode")) continue;
    const raw = node.nodeValue || "";
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let rec = TEXT_ORIG.get(node);
    if (!rec || trimmed !== rec.lastSet) {
      rec = { orig: trimmed, lastSet: trimmed };
      TEXT_ORIG.set(node, rec);
    }
    const target = zh ? translateTextToZh(rec.orig) : translateTextToEn(rec.orig);
    if (target && target !== trimmed) {
      node.nodeValue = raw.replace(trimmed, target);
      rec.lastSet = target;
    } else {
      rec.lastSet = trimmed;
    }
  }
  if (root instanceof Element) {
    const titleEls = [root, ...root.querySelectorAll("[title], [data-loom-tip-src]")];
    for (const el of titleEls) {
      if (el.hasAttribute("title") || el.hasAttribute("data-loom-tip-src")) claimTitle(el);
    }
    for (const attr of ["placeholder", "aria-label"]) {
      const attrEls = [root, ...root.querySelectorAll(`[${attr}]`)];
      for (const el of attrEls) {
        if (el.hasAttribute(attr)) translateAttr(el, attr);
      }
    }
  }
}

export function applyLoomLocale(locale) {
  activeLocale = String(locale || "en");
  if (typeof document !== "undefined") {
    document.documentElement.lang = isLoomZh() ? "zh-CN" : "en";
    hideTip();
    initLoomTooltip();
    translateSubtree(document.body);
    if (!observer && typeof MutationObserver !== "undefined" && document.body) {
      observer = new MutationObserver(() => {
        if (rafScheduled) return;
        rafScheduled = true;
        requestAnimationFrame(() => {
          rafScheduled = false;
          translateSubtree(document.body);
        });
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["title", "placeholder", "aria-label"],
      });
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("loom-locale-change", { detail: { locale: activeLocale, zh: isLoomZh() } }));
  }
}
