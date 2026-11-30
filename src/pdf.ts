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
export interface PdfBlock { heading?: string; cols: PdfCol[]; rows: string[][]; total?: string[]; bold?: boolean }
export function buildPdf(title: string, lines: string[], cols: PdfCol[], rows: string[][], footer: string[]): Uint8Array {
  return buildReport(title, lines, [{ cols, rows }], footer);
}
/** Several titled tables one after another (each table continues over pages and repeats its header). */
export function buildReport(title: string, lines: string[], blocks: PdfBlock[], footer: string[]): Uint8Array {
  const pages: string[][] = [];
  let ops: string[] = []; let y = H - M;
  const text = (x: number, yy: number, s: string, size = 9, bold = false) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${esc(s)}) Tj ET`);
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = H - M; };
  text(M, y - 14, title, 16, true); y -= 32;
  for (const l of lines) { text(M, y, fit(l, W - 2 * M, 9), 9); y -= 13; }
  y -= 8;
  const header = (cols: PdfCol[]) => {
    let x = M; ops.push('0.9 0.9 0.9 rg'); ops.push(`${M} ${y - 4} ${W - 2 * M} 15 re f`); ops.push('0 0 0 rg');
    for (const c of cols) { text(c.right ? x + c.w - cw(c.title, 9) - 3 : x + 3, y, c.title, 9, true); x += c.w; }
    y -= 17;
  };
  const row = (cols: PdfCol[], r: string[], bold = false) => {
    let x = M;
    cols.forEach((c, i) => { const v = fit(r[i] || '', c.w - 6, 9); text(c.right ? x + c.w - cw(v, 9) - 3 : x + 3, y, v, 9, bold); x += c.w; });
    ops.push('0.85 0.85 0.85 RG'); ops.push(`${M} ${y - 4} m ${W - M} ${y - 4} l S`); ops.push('0 0 0 RG');
    y -= 14;
  };
  for (const bl of blocks) {
    if (bl.heading) { if (y < M + 70) newPage(); y -= 6; text(M, y, fit(bl.heading, W - 2 * M, 11), 11, true); y -= 16; }
    header(bl.cols);
    for (const r of bl.rows) { if (y < M + 30) { newPage(); header(bl.cols); } row(bl.cols, r, bl.bold); }
    if (bl.total) { if (y < M + 30) { newPage(); header(bl.cols); } row(bl.cols, bl.total, true); }
    y -= 8;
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
