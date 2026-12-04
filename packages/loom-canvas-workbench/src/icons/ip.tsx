'use client';

import { Hand, LayoutDashboard, Minus, MousePointer2, Plus } from 'lucide-react';

/**
 * 画布底栏工具统一走 Lucide（1.75 线宽），与全站视觉体系严格一致。
 */

type IpProps = {
  className?: string;
  size?: number | string;
};

const DEFAULT_SIZE = 16;
const STROKE = 1.75;

/** 指针 */
export function IpPointer({ className, size = DEFAULT_SIZE }: IpProps) {
  return <MousePointer2 className={className} size={size} strokeWidth={STROKE} aria-hidden="true" />;
}

/** 抓手 */
export function IpHand({ className, size = DEFAULT_SIZE }: IpProps) {
  return <Hand className={className} size={size} strokeWidth={STROKE} aria-hidden="true" />;
}

/** 放大 / 新建 */
export function IpPlus({ className, size = DEFAULT_SIZE }: IpProps) {
  return <Plus className={className} size={size} strokeWidth={STROKE} aria-hidden="true" />;
}

/** 缩小 */
export function IpMinus({ className, size = DEFAULT_SIZE }: IpProps) {
  return <Minus className={className} size={size} strokeWidth={STROKE} aria-hidden="true" />;
}

/** 整理布局 */
export function IpTidy({ className, size = DEFAULT_SIZE }: IpProps) {
  return <LayoutDashboard className={className} size={size} strokeWidth={STROKE} aria-hidden="true" />;
}
