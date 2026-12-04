import { describe, expect, it } from 'vitest';
import { encodeSignal, decodeSignal } from '../webrtcSignaling';
import type { CompactSignal } from '../compactSignaling';

describe('WebRTC signalling encoding', () => {
  it('decodes UTF-8 data from the existing base64url wire format', () => {
    const payload: CompactSignal = { t: 'o', u: 'シグナル', p: 'password', f: 'ABCD', s: 'actpass', c: '' };
    const encoded = encodeSignal(payload);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSignal(encoded)).toEqual(payload);
  });
});
