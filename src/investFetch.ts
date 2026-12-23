/* Investment sync: reads the mails he already gets (Dhan, CDSL statement, bank FD receipts) and pulls free
   prices. Everything runs on the phone. No key, no login, no server, nothing uploaded. */
import { DB } from './types';
import { getToken } from './google';
import { loadPdfJs } from './pdfjs';
import {
  InvDemat,
  InvFd,
  InvLot,
  InvMfH,
  InvState,
  emptyInvest,
  isoToday,
  matchAmfi,
  matchAmfiByIsin,
  mergeFds,
  mergeLots,
  normScheme,
  parseAmfi,
  parseCas,
  parseDhanAllotment,
  parseDhanSnapshot,
  parseFdText,
  isPdfPart,
  parseYahoo,
  toPaise,
} from './invest';

const GAPI = 'https://gmail.googleapis.com/gmail/v1/users/me';

/* Two keys are needed to read his PDFs, and both stay on this phone only: never in the data file, never in
   the Google Drive backup the app already makes.
   - The CDSL statement (and Dhan's own statement) opens with the PAN in capitals.
   - A bank FD receipt opens with the bank's own password (SBM: first 4 letters of the name + DDMM). */
const PASS_KEY = 'et_invest_pdfpass';
const PAN_KEY = 'et_invest_pan';

export function getPdfPass(): string {
  try { return localStorage.getItem(PASS_KEY) || ''; } catch { return ''; }
}
export function setPdfPass(v: string): void {
  try { localStorage.setItem(PASS_KEY, v); } catch { /* ignore */ }
}
export function getPan(): string {
  try { return localStorage.getItem(PAN_KEY) || ''; } catch { return ''; }
}
export function setPan(v: string): void {
  try { localStorage.setItem(PAN_KEY, String(v || '').toUpperCase().trim()); } catch { /* ignore */ }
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

interface MailText {
  text: string;
  date: string;
  subject: string;
  from: string;
  pdfs: { partId: string; name: string }[];
}

/** Plain text of a message: the text/plain part if there is one, else the html with tags stripped. */
async function messageText(token: string, id: string): Promise<MailText> {
  const msg = await gget(token, `/messages/${id}?format=full`);
  const head = (msg.payload?.headers || []) as { name: string; value: string }[];
  const h = (n: string) => (head.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || '');
  const plains: string[] = [];
  const htmls: string[] = [];
  const pdfs: { partId: string; name: string }[] = [];
  const walk = async (p: any) => {
    if (!p) return;
    const mt = String(p.mimeType || '').toLowerCase();
    if (isPdfPart(mt, String(p.filename || ''))) {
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

function isPasswordError(e: any): boolean {
  const n = String(e?.name || '');
  const c = Number(e?.code || 0);
  return /password/i.test(n) || c === 1 || c === 2;
}

/** Text of a PDF on the phone, one line per printed row so tables can be read. pdf.js is already part of
    the app (Import statement uses it). */
export async function pdfText(data: Uint8Array, password?: string): Promise<string> {
  const pdfjs = await loadPdfJs();
  const params: any = { data };
  if (password) params.password = password;
  const pdf = await pdfjs.getDocument(params).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of (content.items || []) as any[]) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5]);
      let key: number | null = null;
      for (const k of rows.keys()) {
        if (Math.abs(k - y) <= 2) { key = k; break; }
      }
      if (key === null) { key = y; rows.set(key, []); }
      rows.get(key)!.push({ x: it.transform[4], s: it.str });
    }
    const ys = Array.from(rows.keys()).sort((a, b) => b - a);
    for (const y of ys) {
      text += rows.get(y)!.sort((a, b) => a.x - b.x).map((o) => o.s).join(' ').replace(/\s+/g, ' ').trim() + '\n';
    }
  }
  return text;
}

function ymdMinus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

async function amfi(): Promise<string> {
  const r = await get('https://portal.amfiindia.com/spages/NAVAll.txt', undefined, 60000);
  if (!r.ok) throw new Error(`AMFI ${r.status}`);
  return r.text();
}

/** NSE symbol for an ISIN or a security name. Yahoo answers an ISIN query for most ETFs and a name query
    for the rest; only NSE lines are accepted so the price is in rupees. */
async function yahooSymbol(q: string): Promise<string> {
  try {
    const r = await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`, undefined, 15000);
    if (!r.ok) return '';
    const j = await r.json();
    const quotes = (j?.quotes || []) as any[];
    for (const x of quotes) {
      const s = String(x?.symbol || '');
      if (/\.NS$/i.test(s)) return s.replace(/\.NS$/i, '').toUpperCase();
    }
    return '';
  } catch {
    return '';
  }
}

async function yahooPrice(sym: string): Promise<number> {
  try {
    const r = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}.NS?range=1d&interval=1d`, undefined, 20000);
    if (!r.ok) return 0;
    return parseYahoo(await r.json());
  } catch {
    return 0;
  }
}

export interface InvestRun {
  ok: boolean;
  msg: string;
  lots: number;
  fds: number;
  priced: number;
  demat: number;
}

/** Read new investment mails and refresh prices. Safe to call on every app open: it skips work done today. */
export async function refreshInvest(db: DB, save: (fn: (d: DB) => DB) => void, force = false): Promise<InvestRun> {
  const st: InvState = db.invest || emptyInvest();
  const today = isoToday();
  const last = st.lastRun ? Date.parse(st.lastRun) : 0;
  if (!force && last && Date.now() - last < 6 * 3600 * 1000) {
    return { ok: true, msg: 'Already updated today', lots: st.lots.length, fds: st.fds.length, priced: Object.keys(st.prices).length, demat: (st.demat || []).length };
  }

  const pan = getPan();
  const accounts = Array.from(new Set([db.googleEmail, ...(db.gmailAccounts || [])].filter(Boolean) as string[]));
  let lots: InvLot[] = st.lots.slice();
  let fds: InvFd[] = st.fds.slice();
  let snap = st.snap;
  let needPass = false;
  let needPan = !pan;
  const lockedBanks: string[] = [];
  let demat: InvDemat[] = (st.demat || []).slice();
  let mfH: InvMfH[] = (st.mfH || []).slice();
  let casAt = st.casAt || '';
  let casMsg = st.casMsg || '';
  let casMsgId = st.casMsgId || '';
  const steps: string[] = [];
  const notes: string[] = [];

  if (!accounts.length) steps.push('Koi Gmail account set nahi hai (login karo)');
  for (const acc of accounts) {
    const token = await getToken(acc).catch(() => null);
    if (!token) { steps.push('Gmail login nahi chala: ' + acc); continue; }

    /* Dhan: the weekly portfolio total and every "units allotted" mail. */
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

    /* The CDSL statement is the only file that lists what he holds, symbol by symbol. */
    if (!pan) steps.push('PAN nahi hai, statement nahi khol sakte');
    if (pan) {
      try {
        const ids = await searchIds(token, 'subject:"Consolidated Account Statement"', 6);
        steps.push(`CAS mail: ${ids.length} mila`);
        /* the newest statement mail is read once: same mail id means nothing new to download */
        const fresh = ids.length > 0 && !(ids[0] === casMsgId && demat.length);
        if (!ids.length) {
          if (!casMsg) casMsg = 'CDSL statement mail mein nahi mila';
        } else if (!fresh) {
          needPan = false;
        }
        let got = false;
        for (const id of fresh ? ids.slice(0, 3) : []) {
          const m = await messageText(token, id);
          if (!m.pdfs.length) { steps.push('CAS mail mein PDF attachment nahi mila'); continue; }
          const bytes = await attachmentBytes(token, id, m.pdfs[0].partId);
          if (!bytes) { steps.push('CAS PDF download nahi hua'); continue; }
          let text = '';
          try {
            text = await pdfText(bytes, pan);
          } catch (e: any) {
            if (isPasswordError(e)) { needPan = true; casMsg = 'CDSL statement ka password PAN hi hota hai — PAN check karo'; steps.push('CAS PDF: password galat'); }
            else steps.push('CAS PDF nahi khula: ' + String(e?.message || e).slice(0, 90));
            continue;
          }
          const cas = parseCas(text);
          if (!cas) { steps.push('CAS PDF khula par holdings nahi mile'); continue; }
          steps.push(`CAS khula: ${cas.demat.length} demat, ${cas.mf.length} MF`);
          got = true;
          if (!casAt || cas.asOn >= casAt) {
            casAt = cas.asOn;
            demat = cas.demat;
            mfH = cas.mf;
            casMsg = '';
            casMsgId = id;
          }
          break;
        }
        if (got) needPan = false;
      } catch (e: any) {
        notes.push(`CDSL: ${e?.message || e}`);
      }
    }

    /* Bank FD receipts: locked PDFs ask for the bank's own password. */
    try {
      const ids = await searchIds(token, 'subject:("Fixed Deposit Receipt" OR "Fixed Deposit E-receipt" OR "FD Receipt" OR "Term Deposit Receipt" OR "FD Certificate")', 12);
      for (const id of ids) {
        const m = await messageText(token, id);
        if (!m.pdfs.length) { steps.push('FD mail mein PDF attachment nahi mila'); continue; }
        const bank = (m.from.match(/@([\w.-]+)/)?.[1] || 'bank').replace(/^mail\.|^www\./, '');
        const bytes = await attachmentBytes(token, id, m.pdfs[0].partId);
        if (!bytes) { steps.push('FD PDF download nahi hua'); continue; }
        let text = '';
        let opened = false;
        for (const pw of [getPdfPass(), pan]) {
          if (!pw) continue;
          try {
            text = await pdfText(bytes, pw);
            opened = true;
            break;
          } catch (e: any) {
            if (!isPasswordError(e)) break;
          }
        }
        if (!opened) {
          needPass = true;
          const b = bank.split('.')[0].toUpperCase();
          if (!lockedBanks.includes(b)) lockedBanks.push(b);
          steps.push(`FD PDF locked: ${b}`);
          continue;
        }
        const fd = parseFdText(text, bank.split('.')[0].toUpperCase(), 'Bank mail');
        if (fd) { fds = mergeFds(fds, [fd]); steps.push('FD receipt khula: ' + fd.no); }
        else steps.push('FD PDF khula par receipt nahi padhi');
      }
    } catch (e: any) {
      notes.push(`FD mails: ${e?.message || e}`);
    }
  }

  /* ---------- prices ---------- */
  const prices = { ...st.prices };
  const symMap: Record<string, string> = { ...(st.symMap || {}) };
  let navAt = st.navAt;

  const mfIsins = mfH.map((h) => h.isin).filter(Boolean);
  const mfNames = Array.from(new Set(lots.filter((l) => l.kind === 'mf').map((l) => l.name)));
  if ((mfIsins.length || mfNames.length) && navAt !== today) {
    try {
      const rows = parseAmfi(await amfi());
      let hit = 0;
      for (let i = 0; i < mfH.length; i++) {
        const h = mfH[i];
        const row = matchAmfiByIsin(h.isin, rows) || matchAmfi(h.name, rows);
        if (!row) continue;
        prices['MF:' + h.isin] = { p: toPaise(row.nav), d: row.date || today, s: 'AMFI ' + row.code };
        if (!h.srcName) mfH[i] = { ...h, srcName: `${row.name} ${row.plan} ${row.option}`.replace(/\s+/g, ' ').trim() };
        hit++;
      }
      for (let i = 0; i < lots.length; i++) {
        const l = lots[i];
        if (l.kind !== 'mf') continue;
        const row = matchAmfi(l.name, rows);
        if (!row) continue;
        prices['MF:' + normScheme(l.name)] = { p: toPaise(row.nav), d: row.date || today, s: 'AMFI ' + row.code };
        if (row.isin && !l.isin) lots[i] = { ...l, isin: row.isin };
        if (row.isin) prices['MF:' + row.isin] = { p: toPaise(row.nav), d: row.date || today, s: 'AMFI ' + row.code };
        hit++;
      }
      steps.push(`AMFI: ${hit} NAV mile`);
      if (hit) navAt = today;
      const want = mfH.length + mfNames.length;
      if (hit < want) notes.push(`${want - hit} scheme AMFI mein nahi mila`);
    } catch (e: any) {
      notes.push(`AMFI: ${e?.message || e}`);
    }
  }

  /* Per symbol: the CDSL statement gives the units, Yahoo gives today's price (NSE lines only). */
  for (const d of demat) {
    if (!d.units) continue;
    if (d.kind === 'bond') continue;
    if (!symMap[d.isin]) {
      let sym = await yahooSymbol(d.isin);
      if (!sym && d.name) sym = await yahooSymbol(d.name);
      if (sym) symMap[d.isin] = sym;
    }
    const sym = symMap[d.isin];
    if (!sym) continue;
    const have = prices['EQ:' + sym];
    if (have && have.d === today && have.p > 0) continue;
    const p = await yahooPrice(sym);
    if (p) prices['EQ:' + sym] = { p, d: today, s: 'Yahoo' };
    else steps.push('price nahi mila: ' + sym);
  }
  demat = demat.map((d) => ({ ...d, sym: symMap[d.isin] || d.sym }));

  /* Gold per gram: the gold ETF trades near 1/100th of a gram, so its price x 100 is a fair estimate. */
  let goldRate = st.goldRate;
  if (!goldRate || goldRate.d !== today) {
    const p = await yahooPrice('GOLDBEES');
    if (p) goldRate = { p: p * 100, d: today, s: 'GOLDBEES x100' };
  }

  const next: InvState = {
    ...st,
    lots,
    fds,
    snap,
    prices,
    symMap,
    goldRate,
    demat,
    mfH,
    casAt,
    casMsg,
    casMsgId,
    navAt,
    needPass,
    needPan,
    lockedBanks,
    lastSteps: steps.slice(0, 12),
    lastRun: new Date().toISOString(),
  };
  const bits: string[] = [];
  if (demat.length) bits.push(`${demat.filter((d) => d.units).length} demat holdings`);
  if (mfH.length) bits.push(`${mfH.length} MF schemes`);
  else if (lots.length) bits.push(`${lots.length} investment${lots.length === 1 ? '' : 's'}`);
  if (fds.length) bits.push(`${fds.length} FD`);
  if (snap) bits.push('Dhan total');
  if (needPan) bits.push('PAN chahiye');
  if (needPass) bits.push('FD password chahiye');
  if (notes.length) bits.push(notes[0]);
  next.lastMsg = bits.join(' · ');
  save((d) => ({ ...d, invest: next }));
  return { ok: true, msg: next.lastMsg, lots: lots.length, fds: fds.length, priced: Object.keys(prices).length, demat: demat.length };
}

export function investState(db: DB): InvState {
  return db.invest || emptyInvest();
}
