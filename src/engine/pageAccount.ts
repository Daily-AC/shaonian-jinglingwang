import { clearSlotEffects } from './slotEffects.ts';

// The cookie belongs to the browser, the selected account belongs to this page.
// The server still authenticates the session. This hint can only reject work.
let accountId: number | null = null;

export function bindPageAccount(id: number | null): void {
  if (id !== accountId) clearSlotEffects();
  accountId = id;
}

export function pageAccountHeaders(): Record<string, string> {
  return accountId === null ? {} : { 'X-Page-Account': String(accountId) };
}

export function openPageSocket(url: string): WebSocket {
  return accountId === null
    ? new WebSocket(url)
    : new WebSocket(url, 'snjlw.account.' + accountId);
}
