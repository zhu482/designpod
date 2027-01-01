/**
 * Type definitions for DesignPod V7.7 live browser forensic probe results.
 */

export interface V7ProbeVisualModule {
  readonly absY: number;
  readonly yVh: number;
  readonly tag: string;
  readonly role?: string;
  readonly text: string;
  readonly fs: string;
  readonly lh: string;
  readonly lhRatio: number;
  readonly ls: string;
  readonly fw: string;
  readonly color: string;
  readonly align: string;
  readonly twoToneParts?: ReadonlyArray<{
    readonly text: string;
    readonly color: string;
    readonly weight: string;
  }>;
  readonly eyebrow: {
    readonly text: string;
    readonly color: string;
    readonly fs: string;
    readonly gapToH: number;
  } | null;
  readonly hasSubtitle: boolean;
  readonly subtitle: {
    readonly sample: string;
    readonly fs: string;
    readonly lh: string;
    readonly color: string;
    readonly gapFromH: number;
  } | null;
  readonly companionRightDesc?: {
    readonly sample: string;
    readonly fs: string;
    readonly width: number;
  };
  readonly container: {
    readonly size: string;
    readonly bg: string;
    readonly borders: string;
    readonly radii: string;
  };
  readonly mediaInventory?: {
    readonly totalAssets: number;
    readonly videoCount: number;
    readonly videoRoles: readonly string[];
    readonly canvasScrubCount: number;
    readonly layeredDepthCount: number;
    readonly largePhotoCount: number;
    readonly largeSizes: readonly string[];
    readonly mediumIconCount: number;
    readonly mediaDependency: string;
  };
}

export interface V7ProbeVideoEntry {
  readonly role: string;
  readonly cls: string;
  readonly absY: number;
  readonly yVh: number;
  readonly w: number;
  readonly h: number;
  readonly aspect: number;
  readonly fullBleed: boolean;
  readonly autoplay: boolean;
  readonly loop: boolean;
  readonly duration: number;
  readonly hasHlsOrStream: boolean;
  readonly srcHint: string;
}

export interface V7ProbeCanvasEntry {
  readonly role: string;
  readonly cls: string;
  readonly parentCls: string;
  readonly absY: number;
  readonly yVh: number;
  readonly w: number;
  readonly h: number;
  readonly insideSticky: boolean;
  readonly trackHeightVh: number;
}

export interface V7ProbeLayeredDepthStage {
  readonly cls: string;
  readonly absY: number;
  readonly yVh: number;
  readonly heightVh: number;
  readonly layerCount: number;
  readonly hasSandwichedTitle: boolean;
  readonly layers: ReadonlyArray<{
    readonly cls: string;
    readonly parallaxLayer: string | null;
    readonly size: string;
    readonly srcName: string;
  }>;
}

export interface V7ProbeMotionLibsDetail {
  readonly gsap: boolean;
  readonly scrollTrigger: boolean;
  readonly lenis: boolean;
  readonly splitText: boolean;
  readonly drawSvg: boolean;
  readonly draggable: boolean;
  readonly three: boolean;
  readonly framer: boolean;
  readonly hlsVideo: boolean;
}

export interface V7ProbeScrollTriggerEntry {
  readonly trigger: string | null;
  readonly triggerTopVh: number | null;
  readonly triggerHeightVh: number | null;
  readonly startVh: number;
  readonly endVh: number;
  readonly scrub: boolean | number;
  readonly pin: boolean;
  readonly pinEl: string | null;
  readonly hasOnUpdate: boolean;
  readonly targets: ReadonlyArray<{
    readonly targets: readonly string[];
    readonly vars: Readonly<Record<string, unknown>>;
  }>;
}

export interface V7ProbeNavAtTop {
  readonly visibleAtTop: boolean;
  readonly top: number;
  readonly size: string;
  readonly opacity: string;
  readonly transform: string;
}

export interface V7ProbeScrollSample {
  readonly y: number;
  readonly t: string;
  readonly tr: string;
  readonly sc: string;
  readonly ro: string;
  readonly op: number;
  readonly flt: string;
  readonly clip: string;
}

export interface V7ProbeAnimatedCandidate {
  readonly tag: string;
  readonly cls: string;
  readonly text: string;
  readonly size: string;
  readonly yVh: number;
  readonly score: number;
  readonly tSteps: number;
  readonly trSteps: number;
  readonly scSteps: number;
  readonly roSteps: number;
  readonly opSteps: number;
  readonly fltSteps: number;
  readonly clipSteps: number;
  readonly first: V7ProbeScrollSample;
  readonly mid: V7ProbeScrollSample;
  readonly last: V7ProbeScrollSample;
}

export interface V7ProbeHoverTarget {
  readonly id: string;
  readonly tag: string;
  readonly cls: string;
  readonly text: string;
  readonly transition: string;
}

export interface V7ProbeScrollDeltaResult {
  readonly animatedCount: number;
  readonly topAnimated: readonly V7ProbeAnimatedCandidate[];
  readonly hoverTargets: readonly V7ProbeHoverTarget[];
}

export interface V7ProbeParsedMotionTrack {
  readonly el: string;
  readonly yVh: number;
  readonly text: string;
  readonly motion: string;
}

export interface V7ProbeHoverInteraction {
  readonly tag: string;
  readonly cls: string;
  readonly text: string;
  readonly transition: string;
  readonly changes: Readonly<Record<string, string>>;
}

export interface V7ProbeColorEntry {
  readonly hex: string;
  readonly weight: number;
  readonly lum: number;
  readonly chroma: number;
  readonly polarity: "dark" | "light" | "mid";
}

export interface V7ProbePaletteSummary {
  readonly bodyBgHex: string;
  readonly tone: "light" | "dark" | "mixed";
  readonly surfaces: readonly V7ProbeColorEntry[];
  readonly inks: readonly V7ProbeColorEntry[];
  readonly accents: readonly V7ProbeColorEntry[];
  readonly borders: readonly V7ProbeColorEntry[];
}

export interface V7ProbeSpacingBaseUnit {
  readonly unitPx: number;
  readonly matchedSamples: string;
}
