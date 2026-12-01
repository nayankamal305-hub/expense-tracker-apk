/* Invite links for split groups and family/function groups.
   A long random token nobody can guess; the admin can revoke it. The old codes keep working. */

export const TOKEN_LEN = 20;
const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I, same alphabet as the family codes

/** 20 characters from 32: about 100 bits, so guessing is not practical. */
export function newToken(): string {
  const b = new Uint8Array(TOKEN_LEN); crypto.getRandomValues(b);
  return Array.from(b, (x) => A[x % A.length]).join('');
}
export const isToken = (s: string) => new RegExp(`^[A-Z2-9]{${TOKEN_LEN}}$`).test(s);

/** Pull the invite token out of a shared message, or accept the bare token itself. */
export function parseInvite(text: string): string | null {
  if (!text) return null;
  const m = /ETJOIN[: ]([A-Z2-9]{20})/.exec(text.toUpperCase());
  if (m) return m[1];
  const t = text.trim().toUpperCase();
  return isToken(t) ? t : null;
}

/** The WhatsApp message the admin sends. The member copies it and the app picks it up. */
export function inviteMessage(kind: 'group' | 'family', name: string, token: string): string {
  const where = kind === 'group'
    ? 'More > Bill split: groups > Join a group'
    : 'More > Family & function budget > Join with code';
  return [
    `Join "${name}" in my Expense Tracker app.`,
    '1. Copy this whole message.',
    `2. Open Expense Tracker > ${where}. The app picks up the invite by itself, no code to type.`,
    `Invite: ETJOIN:${token}`,
  ].join('\n');
}

/** The invite token on the phone's clipboard, if the member copied the message. */
export async function clipboardInvite(): Promise<string | null> {
  try { const t = await navigator.clipboard.readText(); return t ? parseInvite(t) : null; } catch { return null; }
}
