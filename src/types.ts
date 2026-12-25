import type { InvState } from './invest';

export type TxnKind = 'expense' | 'income' | 'transfer'; // transfer = between the user's own accounts: shown in history, never counted as spending or income
export type Period = 'month' | 'quarter' | 'year' | 'all';

export interface SplitShare {
  name: string;
  phone?: string;
  share: number;
  settled: boolean;
  paid?: number; // how much of this share has actually come back (rupees); a share settles when paid reaches share
  pub?: boolean; // Public: friend is told their running due on WhatsApp. Private (default): only you see it.
}

export interface Tracker {
  id: string;
  name: string;
  price?: number; // per unit (one taken slot)
  start?: string; // YYYY-MM: counting begins this month
  startDay?: number; // 1..28: the month runs from this day to the day before it next month (default 1)
  times: string[]; // 1 to 3 reminder times HH:MM
  log: Record<string, ('y' | 'n' | null)[]>; // date -> state per time slot
  at?: Record<string, (string | null)[]>; // date -> HH:MM each slot was marked (only recorded from v1.9.67 on, today's entries only)
  pause?: TrackerPause[]; // stretches when the tracker was paused: no reminder, not counted, shown as Paused
}

/** A paused stretch of a tracker. to = null means paused until the user resumes it. */
export interface TrackerPause {
  from: string; // YYYY-MM-DD, first paused day
  to: string | null; // YYYY-MM-DD, last paused day (inclusive), or null while it is still paused
}

export interface SplitGroup {
  id: string;
  name: string;
  members: { name: string; phone?: string }[]; // everyone except you (max 9)
  cloud?: { gid: string; code: string; inviteToken?: string }; // shared online: friends join with the 4-digit code or a long invite token
}

export interface Txn {
  id: string;
  renamed?: boolean; // the user chose this name: auto-naming never overwrites it
  userCat?: boolean; // the user chose this category: auto-categorising never overwrites it
  fromKey?: string; // email sender (domain or name), used for allow / ignore by sender
  kind: TxnKind;
  amount: number;
  merchant: string;
  category: string;
  date: string; // YYYY-MM-DD
  note?: string;
  location?: string;
  splits?: SplitShare[];
  splitMode?: 'equal' | 'full' | 'ratio' | 'custom'; // how the split was made, so reopening it shows the same mode
  splitParts?: number[]; // ratio parts per friend, same order as splits
  splitYou?: number; // your ratio parts
  grp?: string; // cloud group id this split belongs to
  receipt?: string; // data URL (small, downscaled)
  time?: string; // HH:MM (24h) exact time
  orig?: string; // original SMS / email text as received
  origFrom?: string; // SMS sender or email account
  source?: 'manual' | 'sms' | 'email' | 'import' | 'recurring';
  createdAt: number;
}

export interface Budget {
  category: string;
  monthlyLimit: number;
  months?: Record<string, number>; // 'YYYY-MM' -> limit for that month only
}

export interface Bill {
  id: string;
  name: string;
  type: 'credit_card' | 'utility' | 'subscription' | 'other';
  amount: number;
  dueDate: string; // YYYY-MM-DD
  paid: boolean;
  minDue?: number;
  auto?: boolean; // found automatically in an SMS / email
  issuer?: string;
  last4?: string;
  addedOn?: string;
}

export interface Account {
  id: string;
  name: string;
  type: 'bank' | 'card' | 'wallet' | 'fd';
  balance: number;
}

export interface MerchantRule {
  id: string;
  merchant: string; // lowercase substring match
  category: string;
}

export interface Recurring {
  id: string;
  name: string;
  amount: number;
  kind: TxnKind;
  category: string;
  frequency: 'monthly' | 'weekly' | 'yearly';
  dayOfMonth?: number;
  nextDate: string; // YYYY-MM-DD
  active: boolean;
}

export interface ReviewItem {
  id: string;
  kind: TxnKind;
  amount: number;
  merchant: string;
  category: string;
  date: string;
  source: 'sms' | 'email' | 'import';
  raw: string;
  time?: string;
  orig?: string;
  origFrom?: string;
  fromKey?: string;
  userCat?: boolean;
  duplicate?: boolean;
}

export interface CustomCategory {
  name: string;
  color: string;
  icon?: string;
  budget?: number;
  kind?: 'income'; // absent = an expense category
}

export interface LoanPayment { id: string; date: string; interest: number; principal: number; added: number; note?: string } // rupees in memory (integer paise on disk); added = extra principal lent / borrowed
export interface Loan {
  id: string; name: string; phone?: string;
  dir: 'lent' | 'borrowed'; // lent: they owe you. borrowed: you owe them
  principal: number; rate: number; rateUnit: 'month' | 'year'; compound: boolean;
  start: string; note?: string;
  payments: LoanPayment[];
  overrides?: Record<string, number>; // period start date -> interest amount fixed by the user
  posted?: Record<string, string>; // period start date -> id of the expense / income entry made from that month's interest
  settledOn?: string;
  remind?: boolean; // reminder notification on each due date
  lastMsg?: string; // date the WhatsApp message was last opened for this entry
}

export interface DB {
  v: number;
  txns: Txn[];
  budgets: Budget[];
  totalBudget?: Budget; // one overall monthly budget (category field unused)
  bills: Bill[];
  accounts: Account[];
  rules: MerchantRule[];
  recurring: Recurring[];
  review: ReviewItem[];
  customCategories: CustomCategory[];
  emailSenders: string[];
  smsSenders: string[]; // SMS sender ids the user chose (e.g. SBIUPI); empty means auto-detect every bank-like SMS as before
  googleEmail: string | null;
  lastSync: string | null;
  lastSyncResult: string | null;
  lastBackup: string | null;
  lastBackupResult: string | null;
  googleClientId: string;
  autoBackup: boolean; // daily backup to Google Drive
  backupTime: string; // HH:MM
  nameRules?: Record<string, string>; // receiver (normalised) -> the name the user chose: applies to all past and future items of that receiver
  seen?: string[]; // fingerprints of every SMS / email payment ever read: nothing is added twice, even after confirm, delete, edit or restore
  ignored?: { id: string; from: 'txns' | 'review'; why: string; item: any }[]; // email items that were not real transactions: kept here, restorable
  allowedSenders?: string[]; // email senders the user restored from Ignored: always allowed
  acctPrefs?: Record<string, { name?: string; hidden?: boolean; mergeInto?: string }>; // edits to the accounts found automatically: rename, hide, merge
  prefs?: { currency?: string; theme?: string; settings?: any }; // app settings kept in the backup
  gmailAccounts: string[]; // extra Gmail accounts used to read bank emails
  groups: SplitGroup[];
  trackers: Tracker[];
  loans?: Loan[];
  invest?: InvState; // Investments tab: holdings read from mails, prices, manual entries
}

export const DEFAULT_CATEGORIES: { name: string; color: string }[] = [
  { name: 'Food & Dining', color: '#ff9f43' },
  { name: 'Groceries', color: '#2ed573' },
  { name: 'Transport', color: '#1e90ff' },
  { name: 'Fuel', color: '#e67e22' },
  { name: 'Shopping', color: '#eccc68' },
  { name: 'Entertainment', color: '#ff6b81' },
  { name: 'Bills & Utilities', color: '#a55eea' },
  { name: 'Health', color: '#ff4757' },
  { name: 'Education', color: '#70a1ff' },
  { name: 'Travel', color: '#7bed9f' },
  { name: 'Personal', color: '#f368e0' },
  { name: 'Interest', color: '#e17055' },
  { name: 'Other', color: '#8395a7' },
];

export const INCOME_CATEGORIES = ['Salary', 'Business', 'Interest', 'Refund', 'Other Income'];

export const DEFAULT_EMAIL_SENDERS = [
  'sbi.co.in',
  'hdfcbank.com',
  'icicibank.com',
  'axisbank.com',
  'kotak.com',
];

export const LIME = '#c8f542';
