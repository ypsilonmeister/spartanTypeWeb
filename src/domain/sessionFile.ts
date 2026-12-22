import type { KeyboardLayout } from '../types/kle';
import type { SessionData } from '../types/session';
import { createValidator } from './validation';

export const SESSION_SCHEMA_VERSION = 1;

const validator = createValidator('session file');

/**
 * セッション JSON を読み込む。schemaVersion / layout の無い旧ファイルは受け付ける。
 * @throws 形式が不正、または未知のスキーマバージョンの場合
 */
export function parseSessionData(json: string): SessionData {
  const data: unknown = JSON.parse(json);
  const record = validator.object(data, 'session');
  validator.array(record.keystrokes, 'keystrokes');
  validator.array(record.frames, 'frames');
  if (record.schemaVersion !== undefined && record.schemaVersion !== SESSION_SCHEMA_VERSION) {
    throw new Error(`Unsupported session schema version: ${String(record.schemaVersion)}`);
  }
  if (record.layout !== undefined) validator.layout(record.layout);
  return data as unknown as SessionData;
}

/** キーの位置・大きさ・刻印・code が一致するか (配色は無視する)。 */
export function isSameLayout(a: KeyboardLayout, b: KeyboardLayout): boolean {
  const shape = (layout: KeyboardLayout) =>
    JSON.stringify(layout.keys.map(({ x, y, w, h, label, code }) => [x, y, w, h, label, code]));
  return !!a.isSplit === !!b.isSplit && shape(a) === shape(b);
}
