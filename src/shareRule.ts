import type { Txn } from './types';
/** Which rows may go to a Family group: expenses made after sharing was switched ON, on or after the group's start date (if the admin set one), never imported history. */
export const shareable = (t: Txn, since: number, shareFrom?: string) => t.kind === 'expense' && t.source !== 'import' && t.createdAt >= since && (!shareFrom || t.date >= shareFrom);
