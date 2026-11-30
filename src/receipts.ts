/* Receipt photos live in the phone's own database (IndexedDB), not in the main data, so many photos do not fill the app storage.
   A transaction keeps only a short reference ("rcpt:...") in its receipt field. Older receipts that are stored as a picture string still work. */
import { uid } from './store';
const DB_NAME = 'et_receipts', STORE = 'r';
let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((res, rej) => { const q = indexedDB.open(DB_NAME, 1); q.onupgradeneeded = () => q.result.createObjectStore(STORE); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  return dbp;
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await open();
  return new Promise((res, rej) => { const r = fn(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => res(r.result as T); r.onerror = () => rej(r.error); });
}
export const isRef = (s?: string) => !!s && s.startsWith('rcpt:');
interface Rec { full: string; thumb: string; at: number; bytes: number }

function loadImg(src: string): Promise<HTMLImageElement> { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('bad image')); i.src = src; }); }
/** Shrink so the text stays readable: longest side up to maxSide, JPEG. */
export async function shrink(src: string, maxSide: number, q: number): Promise<string> {
  const img = await loadImg(src);
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
/** Save a new photo, return its reference. */
export async function saveReceipt(dataUrl: string): Promise<string> {
  const full = await shrink(dataUrl, 1600, 0.8);
  const thumb = await shrink(dataUrl, 320, 0.7);
  const ref = 'rcpt:' + uid();
  await tx('readwrite', (s) => s.put({ full, thumb, at: Date.now(), bytes: Math.round(full.length * 0.75) } as Rec, ref));
  return ref;
}
export async function getReceipt(ref?: string, thumb = false): Promise<string | null> {
  if (!ref) return null;
  if (!isRef(ref)) return ref; // older picture string
  try { const r = await tx<Rec | undefined>('readonly', (s) => s.get(ref)); return r ? (thumb ? r.thumb : r.full) : null; } catch { return null; }
}
export async function deleteReceipt(ref?: string): Promise<void> { if (isRef(ref)) { try { await tx('readwrite', (s) => s.delete(ref!)); } catch { /* ignore */ } } }
export const dataUrlBytes = (u: string) => Math.round((u.length - u.indexOf(',') - 1) * 0.75);
