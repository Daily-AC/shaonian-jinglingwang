import { clearSlotEffects } from './slotEffects.ts';

// The cookie belongs to the browser, the selected account belongs to this page.
// The server still authenticates the session. This hint can only reject work.
let accountId: number | null = null;
let accountEpoch = 0;

export function bindPageAccount(id: number | null): void {
  if (id !== accountId) {
    clearSlotEffects();
    accountEpoch += 1;
  }
  accountId = id;
}

export function getBoundPageAccount(): number | null {
  return accountId;
}

export function getPageAccountEpoch(): number {
  return accountEpoch;
}

export function pageAccountHeaders(): Record<string, string> {
  return accountId === null ? {} : { 'X-Page-Account': String(accountId) };
}

export function pageAccountHeadersFor(id: number | null | undefined): Record<string, string> {
  if (id === undefined) return pageAccountHeaders();
  return id === null ? {} : { 'X-Page-Account': String(id) };
}

export function openPageSocket(url: string): WebSocket {
  return accountId === null
    ? new WebSocket(url)
    : new WebSocket(url, 'snjlw.account.' + accountId);
}
