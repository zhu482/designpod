import {
  BookOpen,
  Bot,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Cpu,
  Ellipsis,
  EllipsisVertical,
  Eraser,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Filter,
  Image,
  Info,
  LoaderCircle,
  type LucideIcon,
  type LucideProps,
  Pencil,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  Video,
  Wand2,
  X,
  ArrowUp,
  ArrowUpRight,
} from "lucide-react";

/**
 * Single source of truth for Loom Web UI icons (`lucide-react`, unified `1.75` stroke weight).
 * Enforces "1 semantic concept = 1 exact Lucide icon" across chat, inspiration, library, canvas, and settings.
 */
export const DESIGNPOD_ICON_STROKE_WIDTH = 1.75;

export type LoomIconComponent = LucideIcon;
export type LoomIconProps = LucideProps;

export const DESIGNPOD_SEMANTIC_ICONS = {
  // Core actions
  edit: Pencil,
  delete: Trash2,
  erase: Eraser,
  close: X,
  copy: Copy,
  check: Check,
  statusOk: CircleCheck,
  more: Ellipsis,
  moreVertical: EllipsisVertical,
  refresh: RefreshCw,
  reset: RotateCcw,
  search: Search,
  filter: Filter,
  tune: SlidersHorizontal,
  settings: Settings,
  sendMessage: ArrowUp,
  sendChannel: Send,
  externalLink: ExternalLink,
  jumpLink: ArrowUpRight,
  loading: LoaderCircle,

  // AI & Roles (strictly separated)
  aiGenerate: Sparkles,
  aiRetouch: Wand2,
  assistant: Bot,
  modelProvider: Cpu,

  // Creative artifacts
  document: FileText,
  code: FileCode2,
  knowledge: BookOpen,
  image: Image,
  video: Video,
  storyboard: Film,
  clip: Scissors,

  // Feedback
  warning: TriangleAlert,
  error: CircleAlert,
  info: Info,
} as const satisfies Record<string, LucideIcon>;

export type LoomSemanticIconKey = keyof typeof DESIGNPOD_SEMANTIC_ICONS;
