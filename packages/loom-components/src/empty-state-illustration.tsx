import styles from './empty-state-illustration.module.css';

export type EmptyStateVariant = 'empty' | 'search' | 'unavailable';

/** Shared geometry and palette; variants describe the state, not the page. */
export function EmptyStateIllustration({ variant = 'empty' }: { variant?: EmptyStateVariant }) {
  return (
    <svg className={styles.scene} viewBox="0 0 160 112" fill="none" aria-hidden="true" focusable="false">
      <ellipse className={styles.ground} cx="80" cy="100" rx="46" ry="4" />
      {variant === 'search' ? <SearchScene /> : variant === 'unavailable' ? <UnavailableScene /> : <EmptyScene />}
    </svg>
  );
}

export function EmptyContentIllustration() {
  return <EmptyStateIllustration variant="empty" />;
}

export function EmptySearchIllustration() {
  return <EmptyStateIllustration variant="search" />;
}

export function UnavailableIllustration() {
  return <EmptyStateIllustration variant="unavailable" />;
}

function EmptyScene() {
  return <>
      <path className={styles.trayBack} d="M45 67a4 4 0 0 1 4-3h62a4 4 0 0 1 4 3l8 18H37l8-18Z" />
      <g transform="rotate(-8 80 44)">
        <path className={styles.paper} d="M61 13h27l15 15v45a4 4 0 0 1-4 4H61a4 4 0 0 1-4-4V17a4 4 0 0 1 4-4Z" />
        <path className={styles.fold} d="M88 13v11a4 4 0 0 0 4 4h11L88 13Z" />
        <path className={styles.detail} d="M68 44h24M68 52h17" />
      </g>
      <path className={styles.trayFront} d="M37 81h25l6 8h24l6-8h25v12a5 5 0 0 1-5 5H42a5 5 0 0 1-5-5V81Z" />
  </>;
}

function SearchScene() {
  return <>
    <g transform="rotate(-8 73 53)">
      <rect className={styles.trayBack} x="44" y="25" width="49" height="67" rx="5" />
      <path className={styles.paper} d="M60 16h27l15 15v51a4 4 0 0 1-4 4H60a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4Z" />
      <path className={styles.fold} d="M87 16v11a4 4 0 0 0 4 4h11L87 16Z" />
      <path className={styles.detail} d="M66 43h24M66 51h15" />
    </g>
    <path className={styles.handle} d="m107 84 13 13" />
    <circle className={styles.lens} cx="96" cy="72" r="18" />
    <path className={styles.lensDetail} d="M85 70a11 11 0 0 1 11-9" />
  </>;
}

function UnavailableScene() {
  return <>
    <path className={styles.trayBack} d="M51 36h58l15 25H36l15-25Z" />
    <path className={styles.paper} d="M36 61h88v31a6 6 0 0 1-6 6H42a6 6 0 0 1-6-6V61Z" />
    <path className={styles.fold} d="M74 36h12l3 25H71l3-25ZM71 61h18v12l-5-3-4 3-4-3-5 3V61Z" />
    <rect className={styles.trayBack} x="48" y="77" width="19" height="10" rx="2" />
    <path className={styles.detail} d="M53 82h9" />
  </>;
}
