export interface DynamicRecord {
  readonly [key: string]: unknown;
}

function runtimeTag(value: unknown): string {
  return Object.prototype.toString.call(value);
}

function isUnboxedPrimitive(value: unknown): boolean {
  return Object(value) !== value;
}

export function isString(value: unknown): value is string {
  return isUnboxedPrimitive(value) && runtimeTag(value) === "[object String]";
}

export function isNumber(value: unknown): value is number {
  return isUnboxedPrimitive(value) && runtimeTag(value) === "[object Number]";
}

export function isBoolean(value: unknown): value is boolean {
  return isUnboxedPrimitive(value) && runtimeTag(value) === "[object Boolean]";
}

export function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return value instanceof Function;
}

export function isObjectValue(value: unknown): value is object | null {
  return value === null || (Object(value) === value && !isFunction(value));
}

export function isDynamicRecord(value: unknown): value is DynamicRecord {
  return value !== null && isObjectValue(value) && !Array.isArray(value);
}

export function decodeRecord(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

export function requiredString(record: DynamicRecord, field: string): string {
  const value = record[field];
  if (!isString(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function requiredNumber(record: DynamicRecord, field: string): number {
  const value = record[field];
  if (!isNumber(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function requiredBoolean(record: DynamicRecord, field: string): boolean {
  const value = record[field];
  if (!isBoolean(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function nullableBoolean(record: DynamicRecord, field: string): boolean | null {
  const value = record[field];
  if (value === null || isBoolean(value)) return value;
  throw new Error(`Invalid ${field}.`);
}

export function nullableString(record: DynamicRecord, field: string): string | null {
  const value = record[field];
  if (value === null || isString(value)) return value;
  throw new Error(`Invalid ${field}.`);
}

export function nullableNumber(record: DynamicRecord, field: string): number | null {
  const value = record[field];
  if (value === null || isNumber(value)) return value;
  throw new Error(`Invalid ${field}.`);
}
