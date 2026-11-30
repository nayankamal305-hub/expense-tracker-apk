/* App settings that every user can change (More > Settings). Stored on the phone and saved inside backups. */
export type StartTab = 'home' | 'analyse' | 'history' | 'bills' | 'more';
export interface Settings { mailEvery: number; decimals: boolean; startTab: StartTab; accent: string; compact: boolean; monthStart: number; loanRate: 'month' | 'year'; loanCompound: boolean; loanMsg: string }
const K = 'et_settings_v1';
export const DEFAULT_LOAN_MSG = 'Hi {name}, this is a reminder about the money I gave you.\nPrincipal left: {principal}\nInterest rate: {rate}\n{months}\nInterest paid so far: {paid}\nInterest due now: {due}\nTotal to pay: {total}\nPlease pay when you can. Thank you.';
export const DEFAULTS: Settings = { mailEvery: 30, decimals: false, startTab: 'home', accent: '', compact: false, monthStart: 1, loanRate: 'month', loanCompound: false, loanMsg: DEFAULT_LOAN_MSG };
export const ACCENTS: { name: string; color: string }[] = [
  { name: 'Mint', color: '' }, { name: 'Lime', color: '#c8f542' }, { name: 'Sky', color: '#5ab0ff' }, { name: 'Violet', color: '#b18cff' },
  { name: 'Orange', color: '#ffa94d' }, { name: 'Pink', color: '#ff7eb6' }, { name: 'Gold', color: '#f5c542' },
];
let cur: Settings = (() => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(K) || '{}') }; } catch { return { ...DEFAULTS }; } })();
export const getSettings = (): Settings => cur;
function hexRgb(h: string): string { const m = /^#([0-9a-f]{6})$/i.exec(h); if (!m) return ''; const n = parseInt(m[1], 16); return `${n >> 16},${(n >> 8) & 255},${n & 255}`; }
export function applySettings() {
  try {
    const r = document.documentElement.style;
    if (cur.accent && hexRgb(cur.accent)) { r.setProperty('--accent', cur.accent); r.setProperty('--accent-rgb', hexRgb(cur.accent)); r.setProperty('--onaccent', '#101010'); }
    else { r.removeProperty('--accent'); r.removeProperty('--accent-rgb'); r.removeProperty('--onaccent'); }
    document.documentElement.setAttribute('data-compact', cur.compact ? '1' : '0');
  } catch { /* ignore */ }
}
export function setSettings(p: Partial<Settings>) {
  cur = { ...cur, ...p };
  try { localStorage.setItem(K, JSON.stringify(cur)); } catch { /* ignore */ }
  applySettings();
  try { window.dispatchEvent(new Event('et-settings')); } catch { /* ignore */ }
}
applySettings();
