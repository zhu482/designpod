'use client';

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Clock,
  Code,
  Compass,
  Copy,
  Download,
  Ellipsis,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderOpen,
  GalleryHorizontal,
  GitBranch,
  GripVertical,
  House,
  Image,
  Layers,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  Music,
  Package,
  Palette,
  PanelsTopLeft,
  Pencil,
  Play,
  Plus,
  Presentation,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Table2,
  Tag,
  Trash2,
  TriangleAlert,
  Type,
  Users,
  Video,
  X,
} from 'lucide-react';

/**
 * 统一工作台图标入口：全部功能图标 100% 走 Lucide，统一默认线宽 1.75，颜色继承 currentColor。
 */

const LIBRARY_ICONS = {
  'artifact-text': FileText,
  'artifact-page': PanelsTopLeft,
  'artifact-presentation': Presentation,
  'artifact-image': Image,
  'artifact-video': Video,
  browser: Compass,
  type: Type,
  'gallery-horizontal': GalleryHorizontal,
  scissors: Scissors,
  storyboard: Film,
  clip: Scissors,
  sparkle: Sparkles,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-down': ArrowDown,
  'chevron-right': ChevronRight,
  'chevron-down': ChevronDown,
  folder: Folder,
  'folder-open': FolderOpen,
  edit: Pencil,
  plus: Plus,
  close: X,
  play: Play,
  'message-circle-question': MessageCircleQuestion,
  bot: Bot,
  'git-branch': GitBranch,
  'circle-check': CircleCheck,
  package: Package,
  search: Search,
  refresh: RefreshCw,
  download: Download,
  copy: Copy,
  trash: Trash2,
  check: Check,
  eye: Eye,
  home: House,
  help: CircleHelp,
  more: Ellipsis,
  expand: Maximize2,
  collapse: Minimize2,
  file: File,
  text: FileText,
  image: Image,
  video: Video,
  layers: Layers,
  clock: Clock,
  users: Users,
  tag: Tag,
  grip: GripVertical,
  alert: TriangleAlert,
  code: Code,
  book: BookOpen,
  page: PanelsTopLeft,
  presentation: Presentation,
  palette: Palette,
  table: Table2,
  'bar-chart': BarChart3,
  music: Music,
};

export type IconName = keyof typeof LIBRARY_ICONS;

export function Icon({
  name,
  size = 14,
  strokeWidth,
  className,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const Glyph = LIBRARY_ICONS[name];
  return (
    <Glyph
      className={className}
      size={size}
      strokeWidth={strokeWidth ?? 1.75}
      aria-hidden="true"
      focusable="false"
    />
  );
}
