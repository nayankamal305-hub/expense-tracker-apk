/* A statement for one person's pending splits, in English or Hindi, saved as a PDF and shared.
   English is written as normal PDF text. Hindi is drawn on the phone first (the canvas shapes
   Devanagari correctly) and the page is embedded as an image, because the built-in PDF fonts
   only carry Latin letters. Amounts stay in English digits in both languages. */
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { buildPdf, buildPdfImages, PdfCol, PdfImagePage } from './pdf';
import type { PersonSplitRow } from './split';

export type SplitLang = 'en' | 'hi';

const p2 = (n: number) => Math.round((isFinite(n) ? n : 0) * 100);

/** Rs 1,200 - grouped Indian style, paise only when there are any. */
export function rs(n: number): string {
  const v = p2(n);
  const neg = v < 0;
  const abs = Math.abs(v);
  const whole = Math.floor(abs / 100);
  const paise = abs % 100;
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-Rs ' : 'Rs ') + (rest ? grouped + ',' + last3 : last3) + (paise ? '.' + String(paise).padStart(2, '0') : '');
}

/** 2026-12-05 -> 05/12/2026 */
export function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

export interface SplitPdfLine { date: string; merchant: string; bill: number; share: number; mine: number; pending: number }
export interface SplitPdfModel {
  name: string;
  from: string;
  to: string;
  lines: SplitPdfLine[]; // pending bills only, oldest first
  totalPending: number; // their part of the pending bills
  paidSoFar: number; // everything already paid back, including part payments
  balance: number; // what is still owed
  madeOn: string;
}

/** The statement's content: only the bills that still have something pending, oldest first. */
export function splitPdfModel(rows: PersonSplitRow[], name: string, madeOn: string): SplitPdfModel {
  const pending = rows.filter((r) => r.remaining > 0).slice().sort((a, b) =>
    (a.date + ' ' + (a.time || '00:00')).localeCompare(b.date + ' ' + (b.time || '00:00')) || a.createdAt - b.createdAt);
  const lines: SplitPdfLine[] = pending.map((r) => ({
    date: r.date, merchant: r.merchant, bill: r.amount, share: r.share, mine: r.mine, pending: r.remaining,
  }));
  const totalPending = lines.reduce((a, l) => a + p2(l.share), 0) / 100;
  const paidSoFar = rows.reduce((a, r) => a + p2(r.paid), 0) / 100;
  const balance = rows.reduce((a, r) => a + p2(r.remaining), 0) / 100;
  return {
    name,
    from: lines.length ? lines[0].date : '',
    to: lines.length ? lines[lines.length - 1].date : '',
    lines,
    totalPending,
    paidSoFar,
    balance,
    madeOn,
  };
}

interface Labels {
  title: string;
  for: string;
  range: string;
  onlyPending: string;
  made: string;
  cols: string[];
  totalPending: string;
  paidSoFar: string;
  balance: string;
}

export function splitPdfLabels(lang: SplitLang): Labels {
  if (lang === 'hi') {
    return {
      title: 'बंटवारे का हिसाब',
      for: 'नाम',
      range: 'बकाया लेन-देन की तारीख',
      onlyPending: 'सिर्फ बकाया लेन-देन',
      made: 'बना',
      cols: ['तारीख', 'कहाँ / किसको', 'बिल', 'उनका हिस्सा', 'आपका हिस्सा', 'बाकी'],
      totalPending: 'कुल बकाया (उनका हिस्सा)',
      paidSoFar: 'पहले चुका दिया',
      balance: 'बाकी',
    };
  }
  return {
    title: 'Split statement',
    for: 'For',
    range: 'Pending bills from',
    onlyPending: 'Pending bills only',
    made: 'Made',
    cols: ['Date', 'Place / payee', 'Bill', 'Their share', 'Your share', 'Pending'],
    totalPending: 'Total pending (their part)',
    paidSoFar: 'Already settled',
    balance: 'Balance',
  };
}

/* 6 columns, in points; together they fit the 523 pt text width. */
const COLW = [62, 166, 62, 63, 62, 70];

/** The same rows for both languages, so the two PDFs always say the same thing. */
export function splitPdfTable(m: SplitPdfModel): { cols: PdfCol[]; rows: string[][]; footer: string[]; head: string[] } {
  const L = splitPdfLabels('en');
  const cols: PdfCol[] = L.cols.map((t, i) => ({ title: t, w: COLW[i], right: i >= 2 }));
  const rows = m.lines.map((l) => [dmy(l.date), l.merchant, rs(l.bill), rs(l.share), rs(l.mine), rs(l.pending)]);
  const footer = [
    `${L.totalPending}: ${rs(m.totalPending)}`,
    `${L.paidSoFar}: ${rs(m.paidSoFar)}`,
    `${L.balance}: ${rs(m.balance)}`,
  ];
  const head = [
    `${L.onlyPending}${m.from ? ` - ${dmy(m.from)} to ${dmy(m.to)}` : ''}`,
    `${L.made} ${dmy(m.madeOn)}`,
  ];
  return { cols, rows, footer, head };
}

/** English: normal PDF text, selectable and small. */
export function buildSplitPdfEn(m: SplitPdfModel): Uint8Array {
  const L = splitPdfLabels('en');
  const { cols, rows, footer, head } = splitPdfTable(m);
  return buildPdf(`${L.title} - ${m.name}`, [`${L.for}: ${m.name}`, ...head], cols, rows, footer);
}

/* ---------- Hindi: drawn on the phone, embedded as one image per page ---------- */
const PAGE_W = 595, PAGE_H = 842, M = 36, SCALE = 2;
const FONT = '"Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif';

interface Ctx2D { fillStyle: string; font: string; fillRect(x: number, y: number, w: number, h: number): void; fillText(t: string, x: number, y: number): void; measureText(t: string): { width: number }; textAlign: string }

function newPage(): { canvas: HTMLCanvasElement; ctx: Ctx2D } {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W * SCALE;
  canvas.height = PAGE_H * SCALE;
  const c = canvas.getContext('2d') as unknown as Ctx2D & CanvasRenderingContext2D;
  c.scale(SCALE, SCALE);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, PAGE_W, PAGE_H);
  c.textAlign = 'left';
  return { canvas, ctx: c as unknown as Ctx2D };
}

function fit(ctx: Ctx2D, s: string, width: number): string {
  if (ctx.measureText(s).width <= width) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(t + '..').width > width) t = t.slice(0, -1);
  return t + '..';
}

/** Hindi pages, ready to be embedded: one JPEG per page. Runs on the phone (needs a canvas). */
export function renderSplitPdfHi(m: SplitPdfModel): PdfImagePage[] {
  const L = splitPdfLabels('hi');
  const pages: PdfImagePage[] = [];
  let page = newPage();
  let ctx = page.ctx;
  let y = M; // canvas y grows downwards: start at the top margin and move down
  const text = (s: string, size: number, bold = false, x = M) => {
    ctx.font = `${bold ? '700 ' : '400 '}${size}px ${FONT}`;
    ctx.fillText(s, x, y);
  };
  const headerRow = () => {
    ctx.fillStyle = '#eeeeee';
    ctx.fillRect(M, y - 12, PAGE_W - 2 * M, 17);
    ctx.fillStyle = '#111111';
    let x = M;
    L.cols.forEach((c, i) => {
      ctx.font = `700 9px ${FONT}`;
      const t = fit(ctx, c, COLW[i] - 6);
      ctx.fillText(t, i >= 2 ? x + COLW[i] - ctx.measureText(t).width - 3 : x + 3, y);
      x += COLW[i];
    });
    y += 17;
  };
  const made: { canvas: HTMLCanvasElement; ctx: Ctx2D }[] = [];
  const close = () => { made.push(page); };

  ctx.fillStyle = '#111111';
  text(L.title, 17, true); y += 24;
  text(`${L.for}: ${m.name}`, 11, true); y += 16;
  text(`${L.onlyPending}${m.from ? ` - ${dmy(m.from)} - ${dmy(m.to)}` : ''}`, 9); y += 13;
  text(`${L.made} ${dmy(m.madeOn)}`, 9); y += 22;
  headerRow();
  for (const l of m.lines) {
    if (y > PAGE_H - M - 60) { close(); page = newPage(); ctx = page.ctx; ctx.fillStyle = '#111111'; y = M; headerRow(); }
    let x = M;
    const cells = [dmy(l.date), l.merchant, rs(l.bill), rs(l.share), rs(l.mine), rs(l.pending)];
    cells.forEach((v, i) => {
      ctx.font = `400 9px ${FONT}`;
      const t = fit(ctx, v, COLW[i] - 6);
      ctx.fillText(t, i >= 2 ? x + COLW[i] - ctx.measureText(t).width - 3 : x + 3, y);
      x += COLW[i];
    });
    ctx.fillStyle = '#dddddd';
    ctx.fillRect(M, y + 4, PAGE_W - 2 * M, 0.5);
    ctx.fillStyle = '#111111';
    y += 15;
  }
  if (y > PAGE_H - M - 70) { close(); page = newPage(); ctx = page.ctx; ctx.fillStyle = '#111111'; y = M; }
  y += 10;
  for (const line of [`${L.totalPending}: ${rs(m.totalPending)}`, `${L.paidSoFar}: ${rs(m.paidSoFar)}`, `${L.balance}: ${rs(m.balance)}`]) {
    text(line, 10, true); y += 16;
  }
  close();
  made.forEach((pg, i) => {
    const n = `${i + 1} / ${made.length}`;
    pg.ctx.font = `400 8px ${FONT}`;
    pg.ctx.fillStyle = '#666666';
    pg.ctx.fillText(n, PAGE_W - M - pg.ctx.measureText(n).width, PAGE_H - 16);
    const url = pg.canvas.toDataURL('image/jpeg', 0.9);
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const jpeg = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) jpeg[k] = bin.charCodeAt(k);
    pages.push({ jpeg, pw: pg.canvas.width, ph: pg.canvas.height, w: PAGE_W, h: PAGE_H });
  });
  return pages;
}

/** The PDF bytes for either language. */
export async function buildSplitPdf(m: SplitPdfModel, lang: SplitLang): Promise<Uint8Array> {
  if (lang === 'hi') return buildPdfImages(renderSplitPdfHi(m), `${m.name} split`);
  return buildSplitPdfEn(m);
}

/** Save and hand it to the share sheet, where WhatsApp is one tap away. */
export async function shareSplitPdf(bytes: Uint8Array, filename: string): Promise<string> {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(s);
  try {
    await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache });
    const uri = await Filesystem.getUri({ path: filename, directory: Directory.Cache });
    await Share.share({ title: filename, url: uri.uri, dialogTitle: 'Send this PDF' });
    return '';
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (/cancel/i.test(msg)) return '';
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      a.download = filename;
      a.click();
      return 'PDF saved to downloads.';
    } catch {
      return 'Could not save the PDF: ' + msg.slice(0, 90);
    }
  }
}
