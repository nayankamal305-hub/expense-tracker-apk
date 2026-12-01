import type { Txn } from './types';
/** Which rows may go to a Family group: expenses made after sharing was switched ON, never imported history. */
export const shareable = (t: Txn, since: number) => t.kind === 'expense' && t.source !== 'import' && t.createdAt >= since;
