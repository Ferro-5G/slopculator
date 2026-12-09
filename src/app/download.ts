const two = (n: number): string => String(n).padStart(2, '0');
/** Today's date for a file name, by the clock on the wall: toISOString is UTC, which is tomorrow in the evening west of Greenwich. */
export function fileDate(withTime = false): string {
  const d = new Date();
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return withTime ? `${day}-${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}` : day;
}
/** A sheet's name as the start of a file name, or the app's when it has none. */
export function fileStem(sheet: string | null): string {
  const clean = sheet?.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').trim().replace(/\s+/g, '-');
  // Leave room for the date and extension within the usual 255-byte file-name limit.
  const stem = Array.from(clean ?? '').slice(0, 50).join('').replace(/^[.-]+|[.-]+$/g, '');
  return stem || 'slopculator';
}

export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
