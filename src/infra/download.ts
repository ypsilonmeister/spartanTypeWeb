/**
 * 一部のブラウザは click() の後で非同期に URL を読みに行くため、すぐ revoke すると
 * ダウンロードが失敗する。
 */
export const REVOKE_DELAY_MS = 40_000;

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.setAttribute('href', url);
  anchor.setAttribute('download', filename);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
