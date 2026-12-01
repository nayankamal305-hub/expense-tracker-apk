import type { DB } from './types';

export interface SearchHit { title: string; where: string; screen: string }
interface Entry { t: string; where: string; screen: string; kw: string }

/* Things that live inside screens, so the search box finds them like the phone's Settings does. */
const E = (t: string, where: string, screen: string, kw = ''): Entry => ({ t, where, screen, kw });
const STATIC: Entry[] = [
  E('Theme: dark or light', 'Settings', 'settings', 'dark light night mode andhera'),
  E('Accent colour', 'Settings', 'settings', 'color colour rang theme'),
  E('Compact lists', 'Settings', 'settings', 'small less space rows'),
  E('Show paise', 'Settings', 'settings', 'decimals paisa rounding'),
  E('Open on (start screen)', 'Settings', 'settings', 'startup home first screen'),
  E('Month starts on day', 'Settings', 'settings', 'salary cycle month start date'),
  E('Ledger rate and interest default', 'Settings', 'settings', 'loan udhaar byaj compound simple'),
  E('Check Gmail every', 'Settings', 'settings', 'email sync time background'),
  E('App lock PIN', 'App lock', 'lock', 'password fingerprint biometric security'),
  E('Fingerprint', 'App lock', 'lock', 'biometric unlock'),
  E('Sign in with Google', 'Google account', 'google', 'login gmail drive account'),
  E('Gmail accounts to read', 'Google account', 'google', 'email bank add account'),
  E('Google Drive backup', 'Google account', 'google', 'drive cloud save'),
  E('Back up now', 'Backup & restore', 'backup', 'save file download copy'),
  E('Restore from backup', 'Backup & restore', 'backup', 'import file recover wapas'),
  E('Export CSV', 'Export data', 'export', 'excel pdf json download spreadsheet'),
  E('Export Excel or PDF', 'Export data', 'export', 'xls xlsx report'),
  E('Currency and converter', 'Currency & converter', 'currency', 'dollar usd euro rupee rate'),
  E('Add a bank account, card or wallet', 'Accounts & deposits', 'deposits', 'fd deposit balance savings'),
  E('Rename, merge or hide an account', 'Accounts & cards', 'accounts', 'bank card edit delete'),
  E('Spent and received per account', 'Accounts & cards', 'accounts', 'month year quarter all time filter'),
  E('Running AutoPay and next debit date', 'AutoPay', 'autopay', 'auto debit mandate nach subscription'),
  E('Read bank SMS', 'Add from bank SMS', 'sms', 'message inbox paste text'),
  E('Read bank emails', 'Email auto-sync', 'email', 'gmail mail'),
  E('Import Excel, CSV or PDF statement', 'Import statement', 'import', 'xls xlsx file bank statement old data undo'),
  E('Receipt photos', 'Receipts', 'receipts', 'bill picture photo scan'),
  E('Fix names and own transfers', 'Repair names & transfers', 'repair', 'wrong income self transfer naam'),
  E('Auto-categorise rule', 'Auto-categorise rules', 'rules', 'category shop merchant swiggy'),
  E('Recurring bill or subscription', 'Recurring & subscriptions', 'recurring', 'salary rent netflix monthly'),
  E('Daily tracker (tiffin, milk, newspaper)', 'Daily trackers', 'trackers', 'dudh doodh akhbar daily count'),
  E('Lend or borrow money, interest', 'Ledger & interest', 'ledger', 'udhaar loan byaj lent borrowed settle'),
  E('Who owes you from splits', 'Bill split: friends', 'friends', 'settle up friends dues'),
  E('Join a bill-split group (WhatsApp invite or code)', 'Bill split: groups', 'shared', 'group code phone 4-digit trip whatsapp invite'),
  E('Family budget, members and invite', 'Family & function budget', 'family', 'home shared group admin join whatsapp code'),
  E('Start or stop sharing to the family group', 'Family & function budget', 'family', 'share transactions start date'),
  E('Function budget (wedding, event)', 'Family & function budget', 'family', 'shaadi party function expenses'),
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]+/g, ' ');
function matches(hay: string, q: string): boolean { const h = norm(hay); return q.split(/\s+/).filter(Boolean).every((w) => h.includes(w)); }

/** Search the More menu, the settings inside screens, and the user's own items (groups, accounts, rules, trackers, loans, bills, recurring). */
export function searchMore(db: DB, q: string, menu: { label: string; sub: string; screen: string; kw?: string }[], famNames: string[] = []): SearchHit[] {
  const query = norm(q).trim(); if (!query) return [];
  const out: SearchHit[] = []; const seen = new Set<string>();
  const add = (title: string, where: string, screen: string) => { const k = title + '|' + screen; if (!seen.has(k)) { seen.add(k); out.push({ title, where, screen }); } };
  for (const m of menu) if (matches(m.label + ' ' + m.sub + ' ' + (m.kw || ''), query)) add(m.label, 'More', m.screen);
  for (const e of STATIC) if (matches(e.t + ' ' + e.where + ' ' + e.kw, query)) add(e.t, e.where, e.screen);
  for (const g of db.groups || []) if (matches(g.name + ' group', query)) add('Group: ' + g.name, 'Bill split: groups', 'shared');
  for (const n of famNames) if (matches(n + ' family function group', query)) add('Group: ' + n, 'Family & function budget', 'family');
  for (const a of db.accounts || []) if (matches(a.name, query)) add('Account: ' + a.name, 'Accounts & deposits', 'deposits');
  for (const r of db.rules || []) if (matches(r.merchant + ' ' + r.category, query)) add('Rule: ' + r.merchant + ' → ' + r.category, 'Auto-categorise rules', 'rules');
  for (const t of db.trackers || []) if (matches(t.name, query)) add('Tracker: ' + t.name, 'Daily trackers', 'trackers');
  for (const r of db.recurring || []) if (matches(r.name, query)) add('Recurring: ' + r.name, 'Recurring & subscriptions', 'recurring');
  for (const b of db.bills || []) if (matches(b.name, query)) add('Bill: ' + b.name, 'Bills & dues', 'bills');
  for (const l of db.loans || []) if (matches(l.name, query)) add((l.dir === 'lent' ? 'Lent to ' : 'Borrowed from ') + l.name, 'Ledger & interest', 'ledger');
  for (const c of db.customCategories || []) if (matches(c.name + ' category', query)) add('Category: ' + c.name, 'Auto-categorise rules', 'rules');
  return out.slice(0, 40);
}
