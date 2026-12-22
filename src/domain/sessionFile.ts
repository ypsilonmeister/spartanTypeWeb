import type { KeyboardLayout } from '../types/kle';
import type { SessionData } from '../types/session';

export const SESSION_SCHEMA_VERSION = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function isKeyboardLayout(value: unknown): value is KeyboardLayout {
  if (!isRecord(value) || !Number.isFinite(value.width) || !Number.isFinite(value.height)) return false;
  return Array.isArray(value.keys) && value.keys.every((key) =>
    isRecord(key)
    && typeof key.label === 'string'
    && [key.x, key.y, key.w, key.h].every((n) => Number.isFinite(n))
  );
}

/**
 * セッション JSON を読み込む。schemaVersion / layout の無い旧ファイルは受け付ける。
 * @throws 形式が不正、または未知のスキーマバージョンの場合
 */
export function parseSessionData(json: string): SessionData {
  const data: unknown = JSON.parse(json);
  if (!isRecord(data) || !Array.isArray(data.keystrokes) || !Array.isArray(data.frames)) {
    throw new Error('Invalid session file format');
  }
  if (data.schemaVersion !== undefined && data.schemaVersion !== SESSION_SCHEMA_VERSION) {
    throw new Error(`Unsupported session schema version: ${String(data.schemaVersion)}`);
  }
  if (data.layout !== undefined && !isKeyboardLayout(data.layout)) {
    throw new Error('Invalid keyboard layout in session file');
  }
  return data as unknown as SessionData;
}

/** キーの位置・大きさ・刻印が一致するか (配色は無視する)。 */
export function isSameLayout(a: KeyboardLayout, b: KeyboardLayout): boolean {
  const shape = (layout: KeyboardLayout) =>
    JSON.stringify(layout.keys.map(({ x, y, w, h, label }) => [x, y, w, h, label]));
  return !!a.isSplit === !!b.isSplit && shape(a) === shape(b);
}
