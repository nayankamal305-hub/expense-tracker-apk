/* Investment sync: reads the mails he already gets (Dhan, bank FD receipts) and pulls free prices.
   Everything runs on the phone. No key, no login, no server, nothing uploaded. */
import { DB } from './types';
import { getToken } from './google';
import {
  InvState,
  InvLot,
  InvFd,
  emptyInvest,
  isoToday,
  matchAmfi,
  mergeFds,
  mergeLots,
  normScheme,
  parseAmfi,
  parseBhavcopy,
  parseDhanAllotment,
  parseDhanSnapshot,
  parseFdText,
  parseYahoo,
  toPaise,
} from './invest';

const GAPI = 'https://gmail.googleapis.com/gmail/v1/users/me';

/* The FD receipt password is a key, so it stays on this phone only: never in the data file, never in the
   Google Drive backup the app already makes. */
const PASS_KEY = 'et_invest_pdfpass';
export function getPdfPass(): string {
  try { return localStorage.getItem(PASS_KEY) || ''; } catch { return ''; }
}
export function setPdfPass(v: string): void {
  try { localStorage.setItem(PASS_KEY, v); } catch { /* ignore */ }
}

async function get(url: string, token?: string, timeoutMs = 30000): Promise<Response> {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: ac.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } finally {
    clearTimeout(tm);
  }
}

async function gget(token: string, path: string, timeoutMs = 30000): Promise<any> {
  const r = await get(GAPI + path, token, timeoutMs);
  if (!r.ok) throw new Error(`Gmail ${r.status}`);
  return r.json();
}

function b64url(s: string): string {
  const bin = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/'));
  try {
    return decodeURIComponent(escape(bin));
  } catch {
    return bin;
  }
}

function bytesFromB64url(s: string): Uint8Array {
  const bin = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Plain text of a message: the text/plain part if there is one, else the html with tags stripped. */
async function messageText(token: string, id: string): Promise<{ text: string; date: string; subject: string; from: string; pdfs: { partId: string; name: string }[] }> {
  const msg = await gget(token, `/messages/${id}?format=full`);
  const head = (msg.payload?.headers || []) as { name: string; value: string }[];
  const h = (n: string) => (head.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || '');
  const plains: string[] = [];
  const htmls: string[] = [];
  const pdfs: { partId: string; name: string }[] = [];
  const walk = async (p: any) => {
    if (!p) return;
    const mt = String(p.mimeType || '').toLowerCase();
    if (mt === 'application/pdf') {
      const name = (p.filename || 'statement.pdf') as string;
      const partId = String(p.partId || '');
      if (partId) pdfs.push({ partId, name });
    }
    if (mt === 'text/plain' || mt === 'text/html') {
      let data = p.body?.data ? b64url(p.body.data) : '';
      if (!data && p.body?.attachmentId) {
        try {
          const a = await gget(token, `/messages/${id}/attachments/${p.body.attachmentId}`);
          if (a?.data) data = b64url(a.data);
        } catch { /* skip */ }
      }
      if (data) (mt === 'text/plain' ? plains : htmls).push(data);
    }
    for (const c of p.parts || []) await walk(c);
  };
  await walk(msg.payload);
  const plain = plains.join('\n');
  const html = htmls.join('\n').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8377;/g, '₹');
  const ts = Number(msg.internalDate || 0);
  const d = ts ? new Date(ts) : new Date();
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { text: plain || html, date: iso, subject: h('Subject'), from: h('From'), pdfs };
}

async function searchIds(token: string, q: string, max = 40): Promise<string[]> {
  const out: string[] = [];
  let page = '';
  while (out.length < max) {
    const r = await gget(token, `/messages?q=${encodeURIComponent(q)}&maxResults=${Math.min(50, max - out.length)}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    for (const m of r.messages || []) out.push(m.id);
    page = r.nextPageToken || '';
    if (!page) break;
  }
  return out.slice(0, max);
}

async function attachmentBytes(token: string, msgId: string, partId: string): Promise<Uint8Array | null> {
  try {
    const a = await gget(token, `/messages/${msgId}/attachments/${partId}`, 40000);
    return a?.data ? bytesFromB64url(a.data) : null;
  } catch {
    return null;
  }
}

/** Text of a PDF on the phone. pdf.js is already part of the app (Import statement uses it). */
export async function pdfText(data: Uint8Array, password?: string): Promise<string> {
  const pdfjs: any = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const params: any = { data };
  if (password) params.password = password;
  const pdf = await pdfjs.getDocument(params).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((it: any) => it.str).join(' ') + '\n';
  }
  return text;
}

function ymdMinus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

/** NSE end-of-day file for the latest trading day: today, then back up to a week. */
async function bhavcopy(): Promise<{ by: Record<string, number>; date: string }> {
  for (let i = 0; i < 2; i++) {
    const d = ymdMinus(i);
    try {
      const r = await get(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}.csv`, undefined, 25000);
      if (!r.ok) continue;
      const csv = await r.text();
      const parsed = parseBhavcopy(csv);
      if (Object.keys(parsed.by).length > 100) return parsed;
    } catch { /* try the day before */ }
  }
  return { by: {}, date: '' };
}

async function amfi(): Promise<string> {
  const r = await get('https://portal.amfiindia.com/spages/NAVAll.txt', undefined, 60000);
  if (!r.ok) throw new Error(`AMFI ${r.status}`);
  return r.text();
}

export interface InvestRun {
  ok: boolean;
  msg: string;
  lots: number;
  fds: number;
  priced: number;
}

/** Read new investment mails and refresh prices. Safe to call on every app open: it skips work done today. */
export async function refreshInvest(db: DB, save: (fn: (d: DB) => DB) => void, force = false): Promise<InvestRun> {
  const st: InvState = db.invest || emptyInvest();
  const today = isoToday();
  const last = st.lastRun ? Date.parse(st.lastRun) : 0;
  if (!force && last && Date.now() - last < 6 * 3600 * 1000) {
    return { ok: true, msg: 'Already updated today', lots: st.lots.length, fds: st.fds.length, priced: Object.keys(st.prices).length };
  }

  const accounts = Array.from(new Set([db.googleEmail, ...(db.gmailAccounts || [])].filter(Boolean) as string[]));
  let lots: InvLot[] = st.lots.slice();
  let fds: InvFd[] = st.fds.slice();
  let snap = st.snap;
  let needPass = st.needPass;
  const notes: string[] = [];

  for (const acc of accounts) {
    const token = await getToken(acc).catch(() => null);
    if (!token) continue;
    try {
      const ids = await searchIds(token, 'from:no-reply@dhan.co (subject:"units allotted" OR subject:"Weekly Portfolio Analysis")', 40);
      for (const id of ids) {
        const m = await messageText(token, id);
        if (/weekly portfolio/i.test(m.subject)) {
          const s = parseDhanSnapshot(m.text, m.date);
          if (s && (!snap || s.at >= snap.at)) snap = s;
        } else if (/units allotted/i.test(m.subject)) {
          const lot = parseDhanAllotment(m.text, m.date);
          if (lot) lots = mergeLots(lots, [lot]);
        }
      }
    } catch (e: any) {
      notes.push(`Dhan mails: ${e?.message || e}`);
    }
    try {
      const ids = await searchIds(token, 'subject:("Fixed Deposit Receipt" OR "Fixed Deposit E-receipt" OR "FD Receipt" OR "Term Deposit Receipt")', 12);
      for (const id of ids) {
        const m = await messageText(token, id);
        if (!m.pdfs.length) continue;
        const bank = (m.from.match(/@([\w.-]+)/)?.[1] || 'bank').replace(/^mail\.|^www\./, '');
        const bytes = await attachmentBytes(token, id, m.pdfs[0].partId);
        if (!bytes) continue;
        let text = '';
        try {
          text = await pdfText(bytes, getPdfPass());
        } catch (e: any) {
          if (String(e?.name || '').toLowerCase().indexOf('password') >= 0) { needPass = true; continue; }
          continue;
        }
        const fd = parseFdText(text, bank.split('.')[0].toUpperCase(), 'Bank mail');
        if (fd) fds = mergeFds(fds, [fd]);
      }
    } catch (e: any) {
      notes.push(`FD mails: ${e?.message || e}`);
    }
  }

  /* prices */
  const prices = { ...st.prices };
  let navAt = st.navAt;
  const mfNames = Array.from(new Set(lots.filter((l) => l.kind === 'mf').map((l) => l.name)));
  if (mfNames.length && navAt !== today) {
    try {
      const rows = parseAmfi(await amfi());
      let hit = 0;
      for (const name of mfNames) {
        const row = matchAmfi(name, rows);
        if (row) {
          prices['MF:' + normScheme(name)] = { p: toPaise(row.nav), d: row.date || today, s: 'AMFI ' + row.code };
          hit++;
        }
      }
      if (hit) navAt = today;
      if (hit < mfNames.length) notes.push(`${mfNames.length - hit} scheme not found in AMFI`);
    } catch (e: any) {
      notes.push(`AMFI: ${e?.message || e}`);
    }
  }

  /* Per symbol: Yahoo first (a few KB, works from any network), the official NSE close as the fallback.
     NSE's archive 404s from some networks and is a 405 KB download, so it is only fetched when needed. */
  const symbols = Array.from(new Set(lots.filter((l) => l.kind !== 'mf' && l.symbol).map((l) => (l.symbol as string).toUpperCase())));
  if (symbols.length) {
    let bh: { by: Record<string, number>; date: string } | null = null;
    for (const sym of symbols) {
      let done = false;
      try {
        const r = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}.NS?range=1d&interval=1d`, undefined, 20000);
        if (r.ok) {
          const p = parseYahoo(await r.json());
          if (p) { prices['EQ:' + sym] = { p, d: today, s: 'Yahoo' }; done = true; }
        }
      } catch { /* fall through to NSE */ }
      if (done) continue;
      if (!bh) bh = await bhavcopy();
      if (bh.by[sym]) prices['EQ:' + sym] = { p: bh.by[sym], d: bh.date || today, s: 'NSE close' };
    }
  }

  const next: InvState = { ...st, lots, fds, snap, prices, navAt, needPass, lastRun: new Date().toISOString() };
  const bits: string[] = [];
  bits.push(`${lots.length} investment${lots.length === 1 ? '' : 's'}`);
  if (fds.length) bits.push(`${fds.length} FD`);
  if (snap) bits.push('Dhan total');
  if (notes.length) bits.push(notes[0]);
  next.lastMsg = bits.join(' · ');
  save((d) => ({ ...d, invest: next }));
  return { ok: true, msg: next.lastMsg, lots: lots.length, fds: fds.length, priced: Object.keys(prices).length };
}

export function investState(db: DB): InvState {
  return db.invest || emptyInvest();
}
