/** Field checks for data read from files. Errors name the offending field. */
import type { CalibrationHomography } from '../types/calibration';

export function createValidator(subject: string) {
  function fail(field: string, expected: string): never {
    throw new Error(`Invalid ${subject}: ${field} must be ${expected}`);
  }

  function object(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(field, 'an object');
    return value as Record<string, unknown>;
  }

  function array(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) fail(field, 'an array');
    return value;
  }

  function num(value: unknown, field: string): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(field, 'a finite number');
  }

  function str(value: unknown, field: string): void {
    if (typeof value !== 'string') fail(field, 'a string');
  }

  function bool(value: unknown, field: string): void {
    if (typeof value !== 'boolean') fail(field, 'a boolean');
  }

  function numbers(value: unknown, names: string[], field: string): void {
    const record = object(value, field);
    for (const name of names) num(record[name], `${field}.${name}`);
  }

  function matrix(value: unknown, field: string): void {
    const values = array(value, field);
    if (values.length !== 9) fail(field, 'an array of 9 numbers');
    values.forEach((v, i) => num(v, `${field}[${i}]`));
  }

  function homography(value: unknown): CalibrationHomography {
    if (Array.isArray(value)) {
      matrix(value, 'homography');
    } else {
      const split = object(value, 'homography');
      if (split.isSplit !== true) fail('homography.isSplit', 'true');
      matrix(split.left, 'homography.left');
      matrix(split.right, 'homography.right');
    }
    return value as CalibrationHomography;
  }

  function layout(value: unknown): void {
    const record = object(value, 'layout');
    numbers(record, ['width', 'height'], 'layout');
    if (record.isSplit !== undefined) bool(record.isSplit, 'layout.isSplit');
    array(record.keys, 'layout.keys').forEach((key, i) => {
      numbers(key, ['x', 'y', 'w', 'h'], `layout.keys[${i}]`);
      const { label, code } = key as Record<string, unknown>;
      str(label, `layout.keys[${i}].label`);
      // An empty code would match nothing and also switch off the legend fallback.
      if (code !== undefined && (typeof code !== 'string' || code === '')) {
        fail(`layout.keys[${i}].code`, 'a non-empty string');
      }
    });
  }

  function keystrokes(value: unknown): unknown[] {
    const list = array(value, 'keystrokes');
    list.forEach((raw, i) => {
      const keystroke = object(raw, `keystrokes[${i}]`);
      num(keystroke.timestamp, `keystrokes[${i}].timestamp`);
      str(keystroke.key, `keystrokes[${i}].key`);
      str(keystroke.code, `keystrokes[${i}].code`);
    });
    return list;
  }

  return { fail, object, array, num, str, bool, numbers, homography, layout, keystrokes };
}
