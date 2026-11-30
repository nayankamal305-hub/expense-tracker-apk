import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor } from '@capacitor/core';
import { Loan } from './types';
import { upcomingDue, computeLoan } from './ledger';
import { fmtINR, todayStr } from './store';

const KEY = 'et_loan_notif';
function nid(s: string) { let h = 11; for (const c of s) h = (h * 33 + c.charCodeAt(0)) % 2000000000; return h + 1; }
/** Local reminders (free, on the phone): one at 10:00 on each day new interest falls due, for entries with the reminder on.
    Tapping it opens the Ledger with a Send button. The app cannot send WhatsApp by itself. */
export async function scheduleLoanReminders(loans: Loan[]) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const old: number[] = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (old.length) await LocalNotifications.cancel({ notifications: old.map((id) => ({ id })) });
    const today = todayStr(); const list: any[] = [];
    for (const l of loans) if (l.remind) {
      const days = upcomingDue(l, today);
      for (const d of days) { const at = new Date(`${d}T10:00:00`); if (at.getTime() <= Date.now()) continue; list.push({ id: nid(l.id + d), title: `Interest due: ${l.name}`, body: `${fmtINR(computeLoan(l, d).interestDue)} interest is due. Tap to send a reminder on WhatsApp.`, schedule: { at, allowWhileIdle: true }, extra: { loan: l.id } }); }
      // already overdue: remind again tomorrow morning
      if (computeLoan(l, today).interestDue > 0) { const at = new Date(Date.now() + 86400000); at.setHours(10, 0, 0, 0); list.push({ id: nid(l.id + 'od'), title: `Interest overdue: ${l.name}`, body: `${fmtINR(computeLoan(l, today).interestDue)} interest is still unpaid. Tap to send a reminder.`, schedule: { at, allowWhileIdle: true }, extra: { loan: l.id } }); }
    }
    localStorage.setItem(KEY, JSON.stringify(list.map((x) => x.id)));
    if (list.length) {
      const p = await LocalNotifications.checkPermissions();
      if (p.display !== 'granted') { const r = await LocalNotifications.requestPermissions(); if (r.display !== 'granted') return; }
      await LocalNotifications.schedule({ notifications: list });
    }
  } catch { /* ignore */ }
}
let reg = false;
export function registerLoanTap(open: () => void) {
  if (reg || !Capacitor.isNativePlatform()) return; reg = true;
  LocalNotifications.addListener('localNotificationActionPerformed', (ev: any) => { if (ev?.notification?.extra?.loan) open(); });
}
