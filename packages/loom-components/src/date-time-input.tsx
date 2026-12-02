import { useEffect, useRef, useState, type ReactNode, type HTMLAttributes } from 'react';
import { Input } from './form-controls';
import { TimeInput, type TimeInputProps } from './time-input';
import styles from './time-input.module.css';

export interface DateTimeInputProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value: string;
  onValueChange(value: string): void;
  dateLabel: string;
  hourLabel: string;
  minuteLabel: string;
  disabled?: boolean;
  renderTimeInput?: (props: TimeInputProps) => ReactNode;
}
function split(value: string): [string, string] {
  const [date = '', time = ''] = value.split('T');
  return [date, time];
}
/** Keeps date semantics native while sharing the platform-independent time editor. */
export function DateTimeInput({ value, onValueChange, dateLabel, hourLabel, minuteLabel, disabled, className, renderTimeInput, ...props }: DateTimeInputProps) {
  const [fields, setFields] = useState(() => split(value));
  const emitted = useRef(value);
  useEffect(() => {
    if (value !== emitted.current) { setFields(split(value)); emitted.current = value; }
  }, [value]);
  function update(index: number, part: string) {
    const next: [string, string] = [...fields]; next[index] = part;
    setFields(next);
    emitted.current = next.every(Boolean) ? next.join('T') : '';
    onValueChange(emitted.current);
  }
  const timeProps = { value: fields[1], onValueChange: (time: string) => update(1, time), hourLabel, minuteLabel, disabled: Boolean(disabled) };
  return <div {...props} role="group" className={[styles.dateTime, className].filter(Boolean).join(' ')}>
    <Input type="date" aria-label={dateLabel} value={fields[0]} disabled={disabled} onChange={event => update(0, event.target.value)} />
    {renderTimeInput ? renderTimeInput(timeProps) : <TimeInput {...timeProps} />}
  </div>;
}
