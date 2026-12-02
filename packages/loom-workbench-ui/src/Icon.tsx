'use client';

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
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
  Package,
  PanelsTopLeft,
  Pencil,
  Play,
  Plus,
  Presentation,
  RefreshCw,
  Scissors,
  Search,
  Tag,
  Trash2,
  TriangleAlert,
  Type,
  Users,
  Video,
  X,
} from 'lucide-react';

/**
 * 中立工作台图标入口。功能图标走 Lucide，颜色继承 currentColor。
 * storyboard / clip / sparkle 是领域图形，保留手写路径，不换成通用图标。
 */

type LibraryIconName = keyof typeof LIBRARY_ICONS;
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
};

export type IconName = LibraryIconName | LegacyIconName;
type LegacyIconName = 'storyboard' | 'clip' | 'sparkle';

const PATHS: Record<LegacyIconName, string> = {
  storyboard: 'M2.2 3.2h3.2v5.2H2.2zM6.4 3.2h3.2v5.2H6.4zM10.6 3.2h3.2v5.2h-3.2zM3 11.3h10M3 13.2h6.4',
  clip: 'M5 6.7a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM5 12.9a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM6.4 6.2l6.4 6.4M6.4 9.8l6.4-6.4',
  sparkle: 'M6.4 2.6l1 2.7 2.7 1-2.7 1-1 2.7-1-2.7-2.7-1 2.7-1zM11.6 9.2l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z',
};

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
  if (name in LIBRARY_ICONS) {
    const Glyph = LIBRARY_ICONS[name as LibraryIconName];
    return <Glyph className={className} size={size} strokeWidth={strokeWidth ?? 1.7} aria-hidden="true" focusable="false" />;
  }
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? 1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name as LegacyIconName]} />
    </svg>
  );
}
