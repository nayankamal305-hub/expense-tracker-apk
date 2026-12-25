/* Minimal PDF writer (no libraries, no network): a title, a few lines, and a table that continues over pages. Helvetica only, so text is limited to Latin characters; anything else becomes "?". */
export interface PdfCol { title: string; w: number; right?: boolean }
const W = 595, H = 842, M = 36;
const clean = (s: string) => String(s ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/₹/g, 'Rs ').replace(/[^\x20-\x7e]/g, '?');
const esc = (s: string) => clean(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const cw = (s: string, size: number) => clean(s).length * size * 0.5;
function fit(s: string, width: number, size: number): string {
  let t = clean(s); if (cw(t, size) <= width) return t;
  while (t.length > 1 && cw(t + '..', size) > width) t = t.slice(0, -1);
  return t + '..';
}
export function buildPdf(title: string, lines: string[], cols: PdfCol[], rows: string[][], footer: string[]): Uint8Array {
  const pages: string[][] = [];
  let ops: string[] = []; let y = H - M;
  const text = (x: number, yy: number, s: string, size = 9, bold = false) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${esc(s)}) Tj ET`);
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = H - M; };
  text(M, y - 14, title, 16, true); y -= 32;
  for (const l of lines) { text(M, y, fit(l, W - 2 * M, 9), 9); y -= 13; }
  y -= 8;
  const header = () => {
    let x = M; ops.push('0.9 0.9 0.9 rg'); ops.push(`${M} ${y - 4} ${W - 2 * M} 15 re f`); ops.push('0 0 0 rg');
    for (const c of cols) { text(c.right ? x + c.w - cw(c.title, 9) - 3 : x + 3, y, c.title, 9, true); x += c.w; }
    y -= 17;
  };
  header();
  for (const r of rows) {
    if (y < M + 30) { newPage(); header(); }
    let x = M;
    cols.forEach((c, i) => { const v = fit(r[i] || '', c.w - 6, 9); text(c.right ? x + c.w - cw(v, 9) - 3 : x + 3, y, v, 9); x += c.w; });
    ops.push('0.85 0.85 0.85 RG'); ops.push(`${M} ${y - 4} m ${W - M} ${y - 4} l S`); ops.push('0 0 0 RG');
    y -= 14;
  }
  y -= 6;
  for (const f of footer) { if (y < M + 20) { newPage(); } text(M, y, fit(f, W - 2 * M, 10), 10, true); y -= 15; }
  pages.push(ops);
  const objs: string[] = [];
  const n = pages.length;
  // 1 catalog, 2 pages, 3 F1, 4 F2, then page/content pairs
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  pages.forEach((p, i) => {
    const pn = `Page ${i + 1} of ${n}`;
    const body = p.join('\n') + `\nBT /F1 8 Tf ${W - M - 50} 20 Td (${pn}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const off: number[] = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xr = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`;
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return bytes;
}

/* ---------- Image pages ----------
   Hindi cannot be written with the built-in Latin fonts above, so those pages are drawn on the phone
   (canvas does the Devanagari shaping) and embedded here as one JPEG per page, same paper size. */
export interface PdfImagePage {
  jpeg: Uint8Array;
  pw: number; // the image's own pixels
  ph: number;
  w: number; // how big it sits on the page, in points
  h: number;
}

export function buildPdfImages(pages: PdfImagePage[], title = ''): Uint8Array {
  const chunks: Uint8Array[] = [];
  let len = 0;
  const put = (b: Uint8Array) => { chunks.push(b); len += b.length; };
  const putS = (s: string) => {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
    put(b);
  };
  const offsets: Record<number, number> = {};
  const startObj = (n: number) => { offsets[n] = len; putS(`${n} 0 obj\n`); };
  const endObj = () => putS('\nendobj\n');

  const n = Math.max(1, pages.length);
  putS('%PDF-1.4\n');
  startObj(1); putS('<< /Type /Catalog /Pages 2 0 R >>'); endObj();
  startObj(2); putS(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`); endObj();
  pages.forEach((p, i) => {
    const page = 3 + i * 3, content = 4 + i * 3, image = 5 + i * 3;
    startObj(page);
    putS(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
    endObj();
    const ops = `q\n${p.w} 0 0 ${p.h} 0 0 cm\n/Im0 Do\nQ\n`;
    startObj(content); putS(`<< /Length ${ops.length} >>\nstream\n${ops}endstream`); endObj();
    startObj(image);
    putS(`<< /Type /XObject /Subtype /Image /Width ${Math.round(p.pw)} /Height ${Math.round(p.ph)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
    put(p.jpeg);
    putS('\nendstream');
    endObj();
  });
  const last = 3 + (pages.length - 1) * 3 + 2;
  const xref = len;
  const total = last + 1;
  let xr = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) xr += String(offsets[i] ?? 0).padStart(10, '0') + ' 00000 n \n';
  putS(xr);
  putS(`trailer\n<< /Size ${total} /Root 1 0 R${title ? ` /Info << /Title (${esc(title)}) /Producer (Expense Tracker) >>` : ''} >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
