import type { ReactNode } from 'react';
import { joinClassNames } from './class-names';
import { EmptyStateIllustration, type EmptyStateVariant } from './empty-state-illustration';
import styles from './empty-state.module.css';

export interface EmptyStateProps {
  /** No content, no matches, or content not yet available. Defaults to empty. */
  variant?: EmptyStateVariant;
  title: ReactNode;
  description?: ReactNode;
  /** Page-owned actions; shared Button children receive the text-button treatment. */
  action?: ReactNode;
  className?: string;
}

/** Content-only fallback. The host owns available height, placement and live status. */
export function EmptyState({ variant = 'empty', title, description, action, className }: EmptyStateProps) {
  return (
    <section className={joinClassNames(styles.content, className)}>
      <div className={styles.illustration} aria-hidden="true">
        <EmptyStateIllustration variant={variant} />
      </div>
      <h2 className={styles.title}>{title}</h2>
      {description ? <p className={styles.description}>{description}</p> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </section>
  );
}
