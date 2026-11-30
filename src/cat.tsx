import { useState } from 'react';
import { curSym } from './currency';
import { DB } from './types';
import { allCategories, incomeCategories, categoryColor } from './store';

/* Free icons: the phone's own emoji set. No paid assets, no downloads. */
const ICONS: [RegExp, string][] = [
  [/^food|dining|restaurant/i, '🍔'], [/grocer/i, '🛒'], [/^transport|cab|taxi|metro/i, '🚌'], [/^fuel|petrol|diesel/i, '⛽'],
  [/^shopping/i, '🛍️'], [/entertain|movie/i, '🎬'], [/bill|utilit|recharge/i, '💡'], [/^health|medic|pharma/i, '💊'],
  [/^educat|school|course/i, '🎓'], [/^travel|trip|flight/i, '✈️'], [/^personal/i, '🧴'], [/^other income/i, '💰'],
  [/^salary/i, '💼'], [/^business/i, '🏪'], [/^interest/i, '🏦'], [/^refund/i, '↩️'], [/^other/i, '📦'],
  [/rent|home|house/i, '🏠'], [/gift/i, '🎁'], [/gym|fitness|sport/i, '🏋️'], [/pet/i, '🐶'], [/invest|stock|mutual|sip/i, '📈'],
  [/insur/i, '🛡️'], [/subscr|netflix|prime|spotify/i, '🔁'], [/coffee|tea|cafe/i, '☕'], [/snack|sweet/i, '🍿'],
];
export const PICK_ICONS = ['🍔', '☕', '🛒', '🚌', '⛽', '🛍️', '🎬', '💡', '💊', '🎓', '✈️', '🏠', '🎁', '🏋️', '🐶', '📈', '🛡️', '🔁', '🍿', '🧴', '📱', '💻', '🎮', '📚', '🚗', '🏍️', '👕', '💇', '🔧', '👶', '🍺', '🎵', '🧾', '💳', '🏦', '🤝', '❤️', '⭐', '🌴', '📦'];

export function catIcon(db: DB, name: string): string {
  const c = db.customCategories.find((x) => x.name === name);
  if (c?.icon) return c.icon;
  for (const [re, ic] of ICONS) if (re.test(name)) return ic;
  return '🏷️';
}

export function CatIcon({ db, name, size = 28 }: { db: DB; name: string; size?: number }) {
  const color = categoryColor(db, name);
  return (
    <span className="cat-icon" style={{ width: size, height: size, fontSize: Math.round(size * 0.58), background: color + '33', borderColor: color + '88' }} aria-hidden>
      {catIcon(db, name)}
    </span>
  );
}

export function NewCategorySheet({ db, update, close, onCreated, kind = 'expense' }: { kind?: 'expense' | 'income'; db: DB; update: (fn: (d: DB) => DB) => void; close: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState('#7c8cff');
  const [budget, setBudget] = useState('');
  const [msg, setMsg] = useState('');
  function add() {
    const n = name.trim().slice(0, 30);
    if (!n) { setMsg('Type a name.'); return; }
    const taken = kind === 'income' ? incomeCategories(db) : allCategories(db).map((c) => c.name);
    if (taken.some((c) => c.toLowerCase() === n.toLowerCase())) { setMsg('That category already exists.'); return; }
    update((d) => ({ ...d, customCategories: [...d.customCategories, { name: n, color, icon, ...(kind === 'income' ? { kind: 'income' as const } : parseFloat(budget) > 0 ? { budget: parseFloat(budget) } : {}) }] }));
    onCreated(n); close();
  }
  return (
    <div className="sheet-backdrop" style={{ zIndex: 200 }} onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{kind === 'income' ? 'New income category' : 'New category'}</div>
        <input className="input" placeholder="Category name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <div className="sub" style={{ margin: '8px 0 4px' }}>Icon</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {PICK_ICONS.map((i) => <button key={i} className="chip" style={icon === i ? { background: 'var(--accent)', color: 'var(--onaccent)' } : undefined} onClick={() => setIcon(i)}>{i}</button>)}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: 40, height: 36, padding: 0, border: 'none', background: 'none' }} />
          <span className="sub">Colour for charts</span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="cat-icon" style={{ width: 30, height: 30, fontSize: 17, background: color + '33', borderColor: color + '88' }}>{icon}</span>{name.trim() || 'Preview'}</span>
        </div>
        {kind !== 'income' && <input className="input" style={{ marginTop: 8 }} placeholder={`Monthly budget ${curSym()} (optional)`} inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} />}
        {msg && <div className="notice" style={{ marginTop: 8 }}>{msg}</div>}
        <button className="btn-primary" style={{ marginTop: 12, width: '100%' }} onClick={add}>Add category</button>
        <button className="btn-small" style={{ marginTop: 8 }} onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
