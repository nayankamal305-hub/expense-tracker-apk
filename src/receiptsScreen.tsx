import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { DB, Txn } from './types';
import { fmtINR, allCategories } from './store';
import { assignAccounts } from './accounts';
import { getReceipt, deleteReceipt, saveReceipt, dataUrlBytes } from './receipts';

/** Take or pick a photo, store it, return the reference. */
export async function pickReceipt(): Promise<string | null> {
  try {
    const photo = await Camera.getPhoto({ quality: 92, resultType: CameraResultType.DataUrl, source: CameraSource.Prompt, correctOrientation: true });
    return photo.dataUrl ? await saveReceipt(photo.dataUrl) : null;
  } catch { return null; }
}

export function Thumb({ rec, size = 56, onClick }: { rec?: string; size?: number; onClick?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let on = true; getReceipt(rec, true).then((u) => on && setSrc(u)); return () => { on = false; }; }, [rec]);
  return <div onClick={onClick} style={{ width: size, height: size, borderRadius: 8, background: 'rgba(255,255,255,.06)', overflow: 'hidden', flex: 'none', cursor: onClick ? 'pointer' : undefined, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    {src ? <img src={src} alt="receipt" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="sub">{rec ? '…' : ''}</span>}</div>;
}

/** Full-size viewer: pinch to zoom, drag when zoomed, double tap to zoom, buttons for share and delete. */
export function ReceiptViewer({ rec, title, onClose, actions }: { rec: string; title: string; onClose: () => void; actions?: React.ReactNode }) {
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const st = useRef<{ d0?: number; s0: number; x0: number; y0: number; px?: number; py?: number; last: number }>({ s0: 1, x0: 0, y0: 0, last: 0 });
  const [msg, setMsg] = useState('');
  useEffect(() => { let on = true; getReceipt(rec).then((u) => { if (!on) return; if (u) setSrc(u); else setMissing(true); }); return () => { on = false; }; }, [rec]);
  const clamp = (s: number) => Math.min(6, Math.max(1, s));
  const dist = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const onStart = (e: React.TouchEvent) => {
    const r = st.current; r.s0 = z.s; r.x0 = z.x; r.y0 = z.y;
    if (e.touches.length === 2) { r.d0 = dist(e.touches); r.px = undefined; }
    else { r.d0 = undefined; r.px = e.touches[0].clientX; r.py = e.touches[0].clientY; const n = Date.now(); if (n - r.last < 280) setZ(z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }); r.last = n; }
  };
  const onMove = (e: React.TouchEvent) => {
    const r = st.current;
    if (e.touches.length === 2 && r.d0) { const s = clamp(r.s0 * dist(e.touches) / r.d0); setZ({ s, x: s === 1 ? 0 : z.x, y: s === 1 ? 0 : z.y }); }
    else if (e.touches.length === 1 && r.px != null && z.s > 1) setZ({ s: z.s, x: r.x0 + (e.touches[0].clientX - r.px), y: r.y0 + (e.touches[0].clientY! - r.py!) });
  };
  const share = async () => {
    if (!src) return;
    try {
      const name = `receipt-${Date.now()}.jpg`;
      await Filesystem.writeFile({ path: name, data: src.slice(src.indexOf(',') + 1), directory: Directory.Cache });
      const uri = await Filesystem.getUri({ path: name, directory: Directory.Cache });
      await Share.share({ title: 'Receipt', url: uri.uri, dialogTitle: 'Share or save receipt' });
    } catch { setMsg('Could not share here. Long-press the picture to save it.'); }
  };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 300, background: '#000', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 'calc(var(--safe-area-inset-top, 0px) + 8px) 12px 8px' }}>
        <button className="btn-small" onClick={onClose}>‹ Close</button>
        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{title}</div>
        <button className="btn-small" onClick={() => setZ({ s: clamp(z.s + 0.75), x: z.x, y: z.y })}>＋</button>
        <button className="btn-small" onClick={() => setZ({ s: clamp(z.s - 0.75), x: z.s - 0.75 <= 1 ? 0 : z.x, y: z.s - 0.75 <= 1 ? 0 : z.y })}>－</button>
      </div>
      <div onTouchStart={onStart} onTouchMove={onMove} style={{ flex: 1, overflow: 'hidden', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {src && <img src={src} alt="receipt" draggable={false} style={{ maxWidth: '100%', maxHeight: '100%', transform: `translate(${z.x}px,${z.y}px) scale(${z.s})`, transition: 'transform .05s' }} />}
        {missing && <div className="sub" style={{ padding: 20, textAlign: 'center' }}>This photo is not on this phone. Receipt photos are kept on the phone they were taken on and are not in the backup file.</div>}
      </div>
      <div style={{ padding: '8px 12px calc(var(--safe-area-inset-bottom, 0px) + 10px)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {src && <button className="btn-small" onClick={share}>Share</button>}
        {actions}
        {src && <span className="sub" style={{ alignSelf: 'center' }}>{Math.round(dataUrlBytes(src) / 1024)} KB · double tap or pinch to zoom</span>}
        {msg && <div className="sub">{msg}</div>}
      </div>
    </div>
  );
}

export function ReceiptsScreen({ db, update, back, openTxn }: { db: DB; update: (fn: (d: DB) => DB) => void; back: () => void; openTxn: (t: Txn) => void }) {
  const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [acct, setAcct] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [shown, setShown] = useState(20); const [view, setView] = useState<Txn | null>(null); const [confirmDel, setConfirmDel] = useState(false);
  const accts = useMemo(() => assignAccounts(db.txns, db.acctPrefs || {}), [db.txns, db.acctPrefs]);
  const withR = useMemo(() => db.txns.filter((t) => t.receipt), [db.txns]);
  const acctList = useMemo(() => { const m = new Map<string, string>(); for (const t of withR) { const a = accts.get(t.id); if (a) m.set(a.key, a.label); } return [...m.entries()]; }, [withR, accts]);
  const list = useMemo(() => withR.filter((t) => {
    if (q && !`${t.merchant} ${t.note || ''} ${t.category}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (cat && t.category !== cat) return false;
    if (acct && accts.get(t.id)?.key !== acct) return false;
    if (from && t.date < from) return false; if (to && t.date > to) return false;
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt), [withR, q, cat, acct, from, to, accts]);
  const total = list.reduce((a, t) => a + Math.round(t.amount * 100), 0) / 100;
  const cur = view ? db.txns.find((t) => t.id === view.id) : null;
  const del = async (t: Txn) => { const ref = t.receipt; update((d) => ({ ...d, txns: d.txns.map((x) => (x.id === t.id ? { ...x, receipt: undefined } : x)) })); await deleteReceipt(ref); setView(null); setConfirmDel(false); };
  const replace = async (t: Txn) => { const ref = await pickReceipt(); if (!ref) return; const old = t.receipt; update((d) => ({ ...d, txns: d.txns.map((x) => (x.id === t.id ? { ...x, receipt: ref } : x)) })); await deleteReceipt(old); };
  if (cur && cur.receipt) return <ReceiptViewer rec={cur.receipt} title={`${cur.merchant} · ${fmtINR(cur.amount)}`} onClose={() => { setView(null); setConfirmDel(false); }} actions={<>
    <button className="btn-small" onClick={() => { setView(null); openTxn(cur); }}>Open transaction</button>
    <button className="btn-small" onClick={() => replace(cur)}>Replace</button>
    <button className="btn-small" onClick={() => (confirmDel ? del(cur) : setConfirmDel(true))}>{confirmDel ? 'Tap again to delete photo' : 'Delete photo'}</button></>} />;
  return (
    <div className="screen">
      <button className="back-btn" onClick={back}>‹ Back</button>
      <div className="greet">Receipts</div>
      <div className="sub">All receipt photos in one place. Add one from any transaction (Add or Edit, "Add receipt photo"). Photos stay on this phone and are not part of the backup file.</div>
      <div className="card">
        <input className="input" placeholder="Search shop, note or category" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ minWidth: 0, flex: 1 }} type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <input className="input" style={{ minWidth: 0, flex: 1 }} type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <select className="input" style={{ minWidth: 0, flex: 1 }} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{allCategories(db).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</select>
          <select className="input" style={{ minWidth: 0, flex: 1 }} value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">All accounts</option>{acctList.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
        {(q || cat || acct || from || to) && <button className="btn-small" onClick={() => { setQ(''); setCat(''); setAcct(''); setFrom(''); setTo(''); }}>Clear filters</button>}
      </div>
      <div className="sub">{list.length} receipt{list.length === 1 ? '' : 's'} · total {fmtINR(total)}</div>
      {withR.length === 0 && <div className="empty">No receipts yet. Open any transaction, tap Edit, then "Add receipt photo".</div>}
      {withR.length > 0 && list.length === 0 && <div className="empty">No receipt matches these filters.</div>}
      {list.slice(0, shown).map((t) => (
        <div key={t.id} className="card" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Thumb rec={t.receipt} size={64} onClick={() => setView(t)} />
          <div style={{ flex: 1, minWidth: 0 }} onClick={() => setView(t)}>
            <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.merchant}</div>
            <div className="sub">{t.date} · {t.category}{accts.get(t.id) ? ' · ' + accts.get(t.id)!.label : ''}</div>
            <div style={{ fontWeight: 700 }}>{t.kind === 'transfer' ? '⇄ ' : t.kind === 'income' ? '+' : '−'}{fmtINR(t.amount)}</div>
          </div>
          <button className="btn-small" onClick={() => openTxn(t)}>Open</button>
        </div>
      ))}
      {list.length > shown && <button className="btn-small" onClick={() => setShown(shown + 20)}>Show more ({list.length - shown} left)</button>}
    </div>
  );
}
