# 04 · 技术栈分工、防冲突铁律与单文件起手式

> 提炼自 `flash-hero/GOATED-UI-SKILL`（81KB `libraries.md` 选型矩阵与踩坑库）、`SandroHub013/awwwards-skill`（`06-stack.md`）、`greensock/gsap-skills`（官方 2025+ 全免费插件规范）、`tsogjavklann/awwwards-3d`（单文件 ESM Three.js 底座）、`pmndrs/glyph`（TSL 规范）与 `hidobeats` 最小成本选型阶梯。
>
> **总原则：用能实现效果的最轻量技术栈，全页只立 1 套主滚动/渲染驱动，绝不把多个动画引擎堆在同一页互相打架。**

---

## 一、五大技术栈职责分工（最小成本阶梯）

从上往下攀爬——低一层能干净做出来的，绝不往上一层加包体积与维护风险：

| 层级 | 技术栈 | 最擅长干什么（核心职责） | 明确不该干什么 | 体积成本 |
| :--- | :--- | :--- | :--- | :--- |
| **L1** | **纯 CSS / WAAPI** | 悬停/聚焦/按压反馈、弹窗开关、纯 CSS `linear()` 弹簧、简单进度条与叠牌（`animation-timeline: scroll()/view()`）、`View Transitions API` 切页 | 复杂多轨钉屏时间轴、需实时承接拖拽初速度的物理手势 | `0 KB` |
| **L2** | **GSAP 3 + 可选 Lenis** | 复杂卷轴钉屏、纯函数竖滚横移、多段编排时间轴、`SplitText` 切字、`Flip` 布局无缝变形、`MorphSVG`、`DrawSVG` | 简单按钮 hover（杀鸡用牛刀）；转化表单页/后台/文档站禁用 Lenis | `~27 KB` + `5.5 KB` |
| **L3** | **SVG** | 精密路径描边、液态融球遮罩（`feGaussianBlur` + `feColorMatrix`）、跨端真折射玻璃（`feDisplacementMap`）、工程蓝图线框 | 复杂写实人物/实景手绘（易显假，改用真图） | `0 KB` |
| **L4** | **Canvas 2D** | 滚控帧序列播放头、Verlet 物理文字帘、轻量 2D 力场与像素级图形交互 | 常规排版文字（丢 SEO 与可选中）、重型 3D 光照材质 | `0 KB` |
| **L5** | **裸 WebGL / OGL vs Three.js** | **裸 WebGL / OGL（~10KB）**：单图水波折射、双图液态转场、单色光场<br>**Three.js**：真 3D 摄影机轨道、`.glb` 实模、PBR 金属玻璃光照与后处理 | **绝不为了一两张图波纹拖进 240KB 的 Three.js**；无真 3D 需求绝不上 L5 | `10 KB` / `240 KB+` |

> **2025+ 重要事实（防止 AI 写过时废话）**：**GSAP 全部插件（含 `SplitText`、`MorphSVG`、`DrawSVG`、`ScrollTrigger`、`ScrollSmoother`、`Flip`、`Observer`）现已 100% 免费商用**，无需任何 license key 或私有源 token，直接从公共 npm 或 CDN 加载即可。

### 按项目类型的黄金组合速查

| 页面类型 | 推荐组合 | 明确避坑 |
| :--- | :--- | :--- |
| **旗舰品牌 / 奖项级官网 / 作品集** | CSS（微交互）+ **GSAP 3 + Lenis**（可选 OGL/Three.js） | 禁混装 GSAP + Motion + anime；禁混装 Lenis + ScrollSmoother |
| **SaaS 转化落地页 / AI 工具** | CSS + 轻量 JS / Motion（React 用 `motion/react`）+ 最多 1 处 GSAP 演示 | **转化/表单页慎用或禁用 Lenis**；禁满屏粒子与假加载遮罩 |
| **后台管理 / 文档 / 法律页** | **纯 CSS**（`micro-only`） | 禁用一切平滑滚动、卷轴钉屏、WebGL 与过场动画 |
| **DesignPod 单文件 HTML 成品** | 优先 **纯原生零依赖（CSS + 纯函数 rAF）**；复杂卷轴走 **GSAP 3 + Lenis CDN**；真 3D 走 **Three.js ESM `importmap`** | 绝不输出依赖本地 `npm run build` 才能打开的裸 JSX/TSX |

---

## 二、防冲突 6 条工程铁律

1. **Lenis + GSAP 单一时钟同步（杜绝钉屏抖动）**：
   Lenis 必须设 `autoRaf: false` 交给 `gsap.ticker` 统一驱动，切忌各自跑一套 `requestAnimationFrame`；移动端设 `syncTouch: false` 保留原生触控惯性；`gsap.ticker.lagSmoothing(0)` 防掉帧补跳。
2. **Lenis 局部滚动放行**：页面中凡是内部可滚动的弹窗、抽屉、代码块，必须加 **`data-lenis-prevent`**，否则滚轮会被 Lenis 吞掉滑不动。
3. **字体与图片就绪后再测算滚动点**：在 `document.fonts.ready` 及关键大图 `decode()` 完成后调用 `ScrollTrigger.refresh()`；使用 `SplitText` 时开启 `autoSplit: true` 并在 `onSplit` 回调内构建动画，防止字体加载或窗口缩放后换行错位。
4. **显式守卫 `prefers-reduced-motion`**：GSAP、OGL、Three.js、Canvas 2D **默认都不会自动响应系统弱动效开关**，必须显式包裹在 `gsap.matchMedia()` 或 `matchMedia("(prefers-reduced-motion: reduce)")` 内。
5. **单页最多 1 个 WebGL 上下文**：浏览器对单页 WebGL 上下文有硬上限（Chrome 约 16 个）；严禁每张卡片单独新建一个 WebGL `<canvas>`，统一采用全屏共享单画布同步 DOM 坐标（见 `03` 手册）。
6. **React / 框架组件清理**：React 中 GSAP 统一用 `useGSAP()` 自动清理；Motion 统一从 `motion/react` 引入（严禁同时安装旧 `framer-motion` 造成双份打包）；`LazyMotion` 内使用 `m.*` 而非全量 `motion.*`。

---

## 三、DesignPod 单文件 HTML 三套零报错起手式

### 起手式 A · 纯原生零依赖（最轻、离线可用、120fps）
适合：穿门视差、横移画卷、2.5D 抠图重打光、SVG 液态融球、物理文字帘与全部 `01` 手册物理手感。
- **核心骨架**：1 个统一的 `requestAnimationFrame` 主循环 + `const dt = Math.min((now - last) / 1000, 1 / 30)` + `1 - Math.exp(-k * dt)` 帧率无关平滑滚动 + `IntersectionObserver` 离屏休眠 + `visibilitychange` 后台停帧。

### 起手式 B · GSAP 3 + Lenis 卷轴大片起手式（单文件 CDN）
```html
<script src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/gsap.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/ScrollTrigger.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/lenis@1.3.1/dist/lenis.min.js"></script>
<script>
  gsap.registerPlugin(ScrollTrigger);
  const mm = gsap.matchMedia();

  mm.add("(prefers-reduced-motion: no-preference)", () => {
    const lenis = new Lenis({ autoRaf: false, duration: 1.1, smoothWheel: true, syncTouch: false });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (time) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    document.fonts?.ready.then(() => ScrollTrigger.refresh());
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  });
</script>
```

### 起手式 C · Three.js 单文件 ESM 起手式（仅过 `03` 手册第 3 档闸门时使用）
```html
<script type="importmap">
{
  "imports": {
    "three": "https://unpkg.com/three@0.170.0/build/three.module.js",
    "three/addons/": "https://unpkg.com/three@0.170.0/examples/jsm/"
  }
}
</script>
<script type="module">
  import * as THREE from "three";
  import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

  const canvas = document.getElementById("scene");
  const isMobile = matchMedia("(max-width: 768px)").matches;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRoom = new RoomEnvironment();
  scene.environment = pmrem.fromScene(envRoom, 0.04).texture; // 金属/玻璃必配环境光
  envRoom.dispose();
  pmrem.dispose(); // 及时释放临时 GPU 资源

  const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 100); // 偏长焦减少廉价畸变
  camera.position.set(0, 0, 6);

  // 离屏与后台自动休眠 + WebGL 丢上下文回退底层静态图
  let visible = true;
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }, { threshold: 0.05 }).observe(canvas);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); canvas.style.display = "none"; });
  if (reduced) renderer.render(scene, camera); // 弱动效只渲染精美定妆帧（循环中仅在 visible && !document.hidden 时渲染）
</script>
```

---

## 四、高频踩坑急救速查表

| 踩坑现象 | 真正原因 | 一步根治 |
| :--- | :--- | :--- |
| 引入 `@studio-freight/lenis` 报错或过时 | 旧 scope 已退役 | 统一改用 `lenis`（或 React 版 `lenis/react`） |
| 钉屏区块上下抖动 | Lenis 开了 `autoRaf: true` 和 GSAP 双时钟打架 | 设为 `autoRaf: false`，统一挂进 `gsap.ticker` |
| 弹窗/侧边栏里滚轮滑不动 | 被全局 Lenis 拦截 | 给内部可滚容器加 `data-lenis-prevent` |
| 手机点完卡片悬停态一直卡着不退 | 没隔离触控设备 hover | 全部 `:hover` 视觉变化包进 `@media (hover: hover)` |
| 120Hz 高刷屏动画比 60Hz 快一倍 | 写了固定步长 `x += (t - x) * 0.1` | 改为帧率无关 `1 - Math.exp(-k * dt)` |
| Three.js 金属/玻璃材质发黑发平 | 缺环境光贴图或未开色调映射 | 配 `RoomEnvironment`/HDRI + `ACESFilmicToneMapping` + `SRGBColorSpace` |
| 切字动画换行错位或裁掉 `g/y/p` | 字体未就绪就切字 / 裁剪无下边距 | `document.fonts.ready` + `SplitText autoSplit: true` + `padding-bottom: 0.08em; margin-bottom: -0.08em` |
| 生产包 GSAP 插件失效 | Tree-shaking 移除了未注册插件 | 启动处显式 `gsap.registerPlugin(...)` |
