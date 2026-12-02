import type { ButtonHTMLAttributes } from 'react';
import { forwardRef } from 'react';

import styles from './button.module.css';
import { joinClassNames } from './class-names';

export type ButtonVariant =
  | 'default'
  | 'primary'
  | 'primary-ghost'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'subtle';

export type ButtonSize = 'default' | 'sm' | 'xs' | 'icon' | 'icon-sm' | 'icon-xs';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClassNames: Record<ButtonVariant, string | undefined> = {
  default: undefined,
  primary: joinClassNames(styles.primary, 'primary'),
  'primary-ghost': joinClassNames(styles.primaryGhost, 'primary-ghost'),
  secondary: joinClassNames(styles.secondary, 'secondary'),
  outline: joinClassNames(styles.outline, 'outline'),
  ghost: joinClassNames(styles.ghost, 'ghost'),
  subtle: joinClassNames(styles.subtle, 'subtle'),
};

const sizeClassNames: Record<ButtonSize, string | undefined> = {
  default: undefined,
  sm: joinClassNames(styles.sm, 'btn-sm'),
  xs: joinClassNames(styles.xs, 'btn-xs'),
  icon: joinClassNames(styles.icon, 'icon-btn'),
  'icon-sm': joinClassNames(styles.iconSm, 'icon-btn-sm'),
  'icon-xs': joinClassNames(styles.iconXs, 'icon-btn-xs'),
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, type = 'button', variant = 'default', size = 'default', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-ui-button=""
      className={joinClassNames(
        styles.button,
        variantClassNames[variant],
        sizeClassNames[size],
        className,
      )}
      {...props}
    />
  );
});
