import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import styles from './time-input.module.css';

export interface TimeInputProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value: string;
  onValueChange(value: string): void;
  hourLabel: string;
  minuteLabel: string;
  disabled?: boolean;
  required?: boolean;
}

function parts(value: string): [string, string] {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? [value.slice(0, 2), value.slice(3, 5)] : ['', ''];
}

/** A compact 24-hour editor; no platform picker or locale-dependent AM/PM. */
export function TimeInput({ value, onValueChange, hourLabel, minuteLabel, disabled, required, className, ...props }: TimeInputProps) {
  const [fields, setFields] = useState(() => parts(value));
  const emitted = useRef(value);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  useEffect(() => {
    if (value !== emitted.current) { setFields(parts(value)); emitted.current = value; }
  }, [value]);
  function update(next: [string, string]) {
    setFields(next);
    const result = next.every(Boolean) ? next.map(part => part.padStart(2, '0')).join(':') : '';
    emitted.current = result;
    onValueChange(result);
  }
  return <div {...props} role="group" className={[styles.control, className].filter(Boolean).join(' ')} aria-disabled={disabled || undefined}>
    {fields.map((field, index) => <span className={styles.segment} key={index}>
      {index === 1 && <span aria-hidden="true" className={styles.separator}>:</span>}
      <input ref={node => { inputs.current[index] = node; }} type="text" inputMode="numeric" role="spinbutton"
        aria-label={index === 0 ? hourLabel : minuteLabel} aria-valuemin={0} aria-valuemax={index === 0 ? 23 : 59}
        aria-valuenow={field ? Number(field) : undefined} aria-valuetext={field || undefined}
        disabled={disabled} required={required} maxLength={2} placeholder="—" value={field}
        onFocus={event => event.target.select()}
        onBlur={() => setFields(current => { const next: [string, string] = [...current]; if (next[index]) next[index] = next[index]!.padStart(2, '0'); return next; })}
        onChange={event => {
          const text = event.target.value;
          if (!/^\d{0,2}$/.test(text) || Number(text) > (index === 0 ? 23 : 59)) return;
          const next: [string, string] = [...fields]; next[index] = text; update(next);
          if (index === 0 && text.length === 2) inputs.current[1]?.focus();
        }}
        onPaste={event => {
          const pasted = parts(event.clipboardData.getData('text').trim());
          if (pasted.every(Boolean)) { event.preventDefault(); update(pasted); }
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const limit = index === 0 ? 24 : 60;
            const next: [string, string] = [...fields];
            next[index] = String((Number(field) + (event.key === 'ArrowUp' ? 1 : -1) + limit) % limit).padStart(2, '0');
            update(next);
          } else if ((index === 0 && (event.key === ':' || event.key === 'ArrowRight')) || (index === 1 && event.key === 'ArrowLeft')) {
            event.preventDefault(); inputs.current[index === 0 ? 1 : 0]?.focus();
          }
        }} />
    </span>)}
    <span className={styles.format} aria-hidden="true">24h</span>
  </div>;
}
