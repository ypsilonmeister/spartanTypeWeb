export interface EncodeStillRequest {
  type: 'ENCODE';
  id: number;
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export type StillEncoderResponse =
  /** Sent once at startup. */
  | { type: 'READY'; supported: boolean }
  | { type: 'ENCODED'; id: number; image: Blob }
  | { type: 'ENCODE_FAILED'; id: number };
