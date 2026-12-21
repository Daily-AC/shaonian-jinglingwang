import { act, mount, unmount } from '../dom.mjs';
import { fresh, game } from '../menus/kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { PvpArenaModal } from '../../../src/features/pvp/PvpArenaModal.tsx';
import { PvpClientController } from '../../../src/features/pvp/pvpClient.ts';

export const ranked = 'ranked_fair';
export const casual = 'casual_free';
export const fair = '/api/pvp/fair-team';
export const board = '/api/pvp/leaderboard';
export const history = '/api/pvp/history';
export const invite = '/api/friends/duel-invite';

export function rig(t, { connected = true, priorTrack = 'town', save = fresh() } = {}) {
  const ui = game(t, save);
  const sent = [];
  const requests = [];
  const tracks = [];
  const telemetry = [];
  const client = new PvpClientController({
    sender: { send: (msg) => { sent.push(structuredClone(msg)); return true; } },
    onTelemetry: (...entry) => telemetry.push(entry),
  });
  bindPageAccount(1);
  if (connected) client.setConnectionStatus('connected');
  // No audio device, external connection, real clipboard or animated browser is needed.
  t.mock.method(audio, 'getState', () => ({ track: priorTrack }));
  t.mock.method(audio, 'unlock', () => {});
  t.mock.method(audio, 'playBgm', (...args) => tracks.push(args));
  t.mock.method(audio, 'stopBgm', (duration) => tracks.push([null, duration]));
  const oldScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};
  t.after(() => {
    unmount();
    bindPageAccount(null);
    if (oldScroll) HTMLElement.prototype.scrollIntoView = oldScroll;
    else delete HTMLElement.prototype.scrollIntoView;
  });

  const routes = new Map([
    [fair, () => Response.json({ ok: true, builds: [], updatedAt: null })],
    [board, () => Response.json({ season: 'S0', mode: ranked, entries: [], selfRating: null })],
    [history, () => Response.json({ mode: 'all', matches: [] })],
  ]);
  ui.transport.mock.mockImplementation(async (url, options = {}) => {
    const path = url.split('?')[0];
    const request = { url, method: options.method ?? 'GET', headers: options.headers, body: options.body };
    requests.push(request);
    const respond = routes.get(path);
    if (!respond) throw new Error('No local response for ' + path);
    return await respond(request);
  });
  return {
    ...ui, sent, requests, tracks, client, telemetry, routes,
    show: (props) => mount(PvpArenaModal, {
      save, controller: client, currentUserId: 1, v2BattleEnabled: false,
      onToast: (s) => ui.toasts.push(s),
      onClose: ui.action('close'), ...props,
    }),
    receive: (msg) => act(() => { client.handleServerMessage(msg); }),
    status: (next) => act(() => { client.setConnectionStatus(next); }),
    uploads: () => requests.filter((r) => r.url === fair && r.method === 'PUT'),
  };
}
