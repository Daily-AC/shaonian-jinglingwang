import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, click, key, mount, one, unmount } from '../dom.mjs';
import { LoginScreen } from '../../../src/components/LoginScreen.tsx';
import { ServerSelectScreen } from '../../../src/components/EntryScreens.tsx';
import { OnlineTrainerCardModal } from '../../../src/components/SocialModals.tsx';
import { NewAccountAntiScalpModal } from '../../../src/v2/kit/AntiScalpNotice.tsx';
import { StarterSelectV2 } from '../../../src/v2/ceremony/StarterSelectV2.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import {
  ANTI_SCALP_MODAL_COPY,
  FREE_PLAY_BADGE_TEXT,
  FREE_PLAY_SITE_HOST,
  getAntiScalpAckStorageKey,
  hasAckedAntiScalpNotice,
  hasAnyExistingCloudSlot,
  hasExistingSaveProgress,
  markAntiScalpNoticeAcked,
  resetAntiScalpMemoryCacheForTests,
  shouldShowFirstLoginAntiScalpNotice,
} from '../../../src/engine/antiScalpNotice.ts';

const flush = () => act(async () => {
  await new Promise((done) => setImmediate(done));
});

const emptySlots = () => [null, null, null];

const occupiedSummary = (slotIndex = 0) => ({
  slotIndex,
  version: 4,
  playerName: '老玩家小星',
  serverName: '0001 源深镇',
  mapId: 'shanbei',
  starterId: 'huoxintu',
  pearls: 1200,
  badgeCount: 2,
  updatedAt: '2026-12-01T00:00:00.000Z',
});

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    key(i) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k) {
      map.delete(k);
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

test('veteran accounts and saves with existing progress never trigger the first-login anti-scalp card', () => {
  resetAntiScalpMemoryCacheForTests();
  const storage = createMemoryStorage();
  const veteranUser = { id: 101 };

  // 1. Any occupied server slot immediately exempts the account even with empty localStorage.
  assert.equal(hasAnyExistingCloudSlot([occupiedSummary(0), null, null]), true);
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: veteranUser,
      serverSlots: [occupiedSummary(0), null, null],
      storage,
    }),
    false,
  );

  // 2. Unauthenticated or review sandbox states never trigger.
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: null,
      serverSlots: emptySlots(),
      storage,
    }),
    false,
  );
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: veteranUser,
      serverSlots: emptySlots(),
      reviewSandboxActive: true,
      storage,
    }),
    false,
  );

  // 3. Existing save progress markers (party, storage, badges, quests, battles, caught, map, playSeconds, tutorial, demo, ack flag) all exempt.
  const baseFresh = createFreshSave(0, '新手', 'M', '0001 源深镇', 'huoxintu');
  assert.equal(hasExistingSaveProgress(baseFresh), false);

  const veteranMutations = [
    (s) => ({ ...s, isDemoMemory: true }),
    (s) => ({ ...s, party: [...s.party, createSpriteInstance('mianmianqiu', 4)] }),
    (s) => ({ ...s, storage: [createSpriteInstance('mianmianqiu', 4)] }),
    (s) => ({ ...s, caughtSpecies: [...s.caughtSpecies, 'mianmianqiu'] }),
    (s) => ({ ...s, badges: ['badge_victory'] }),
    (s) => ({ ...s, questIndex: 1 }),
    (s) => ({ ...s, completedQuests: ['q1_depart'] }),
    (s) => ({ ...s, stats: { ...s.stats, battlesWon: 1 } }),
    (s) => ({ ...s, stats: { ...s.stats, wildCaught: 1 } }),
    (s) => ({ ...s, playSeconds: 120 }),
    (s) => ({ ...s, mapId: 'route11' }),
    (s) => ({ ...s, flags: { ...s.flags, tutorialStep: 1 } }),
    (s) => ({ ...s, flags: { ...s.flags, xiaowuWarmupDone: true } }),
    (s) => ({ ...s, flags: { ...s.flags, captureTutorialDone: true } }),
    (s) => ({ ...s, flags: { ...s.flags, antiScalpNoticeAck: true } }),
  ];

  for (const mutate of veteranMutations) {
    const mutated = mutate(baseFresh);
    assert.equal(hasExistingSaveProgress(mutated), true);
    assert.equal(
      shouldShowFirstLoginAntiScalpNotice({
        authUser: { id: 202 },
        serverSlots: emptySlots(),
        activeSave: mutated,
        storage,
      }),
      false,
    );
  }
});

test('brand-new account triggers anti-scalp card once and persists dismissal per account across refreshes', () => {
  resetAntiScalpMemoryCacheForTests();
  const storage = createMemoryStorage();
  const newUserA = { id: 301 };
  const newUserB = { id: 302 };

  // Brand-new account with 0 slots triggers on first login.
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: newUserA,
      serverSlots: emptySlots(),
      storage,
    }),
    true,
  );

  // Dismiss persists to localStorage and suppresses re-show.
  markAntiScalpNoticeAcked(newUserA.id, storage);
  assert.equal(storage.getItem(getAntiScalpAckStorageKey(newUserA.id)), '1');
  assert.equal(hasAckedAntiScalpNotice(newUserA.id, storage), true);
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: newUserA,
      serverSlots: emptySlots(),
      storage,
    }),
    false,
  );

  // Simulated page refresh (in-memory cache cleared, localStorage kept): still suppressed.
  resetAntiScalpMemoryCacheForTests();
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: newUserA,
      serverSlots: emptySlots(),
      storage,
    }),
    false,
  );

  // Another distinct brand-new account on the same browser still gets the notice once.
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: newUserB,
      serverSlots: emptySlots(),
      storage,
    }),
    true,
  );

  // Restricted storage (throws on setItem/getItem) still remembers dismissal in memory.
  const brokenStorage = {
    getItem() {
      throw new Error('storage blocked');
    },
    setItem() {
      throw new Error('storage blocked');
    },
  };
  markAntiScalpNoticeAcked(405, brokenStorage);
  assert.equal(hasAckedAntiScalpNotice(405, brokenStorage), true);
  assert.equal(
    shouldShowFirstLoginAntiScalpNotice({
      authUser: { id: 405 },
      serverSlots: emptySlots(),
      storage: brokenStorage,
    }),
    false,
  );
});

test('lightweight free-play corner badge renders on login, register, char select, server select, starter ceremony, and trainer card', async (t) => {
  t.mock.method(audio, 'playSfx', () => {});
  t.mock.method(audio, 'playBgm', () => {});
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('/api/channels/stats')) {
      return Response.json({ ok: true, channels: [], totalOnline: 0 });
    }
    return Response.json({ ok: true });
  });

  const noop = () => {};
  const user = { id: 88, username: 'fresh_demo', displayName: '晴风', quwanId: '80001234' };

  // 1. Login hall & Register hall
  const updateLogin = mount(LoginScreen, {
    authUser: null,
    serverSlots: emptySlots(),
    cachedStore: { version: 1, lastSlotIndex: null, slots: emptySlots() },
    onAuthSuccess: noop,
    onLogout: noop,
    onSelectSlot: noop,
    onCreateNew: noop,
    onDeleteSlot: noop,
    onBack: noop,
  });
  await flush();
  await flush();
  const loginBadge = one('[data-testid="free-play-badge-login"]');
  assert.equal(loginBadge.textContent, FREE_PLAY_BADGE_TEXT);
  assert.ok(loginBadge.textContent.includes(FREE_PLAY_SITE_HOST));
  assert.ok(loginBadge.textContent.includes('免费公益项目'));
  assert.ok(loginBadge.textContent.includes('付费购买即为被骗'));

  click('[data-testid="v2-auth-go-register"]');
  await flush();
  const regBadge = one('[data-testid="free-play-badge-register"]');
  assert.equal(regBadge.textContent, FREE_PLAY_BADGE_TEXT);

  // 2. Character select hall
  updateLogin({ authUser: user });
  await flush();
  await flush();
  const charBadge = one('[data-testid="free-play-badge-char_select"]');
  assert.equal(charBadge.textContent, FREE_PLAY_BADGE_TEXT);

  // 3. Server select hall
  mount(ServerSelectScreen, {
    selectedServer: '0001 源深镇',
    onConfirm: noop,
    onBack: noop,
  });
  await flush();
  await flush();
  const serverBadge = one('[data-testid="free-play-badge-server_select"]');
  assert.equal(serverBadge.textContent, FREE_PLAY_BADGE_TEXT);

  // 4. Starter selection ceremony (including 炎晶兔 mega preview)
  mount(StarterSelectV2, {
    trainerName: '小趣',
    serverName: '0001 源深镇',
    submitting: false,
    initialStarter: 'huoxintu',
    onConfirmStarter: noop,
    onBackToPrologue: noop,
  });
  await flush();
  click('[data-testid="v2-starter-evo-3"]');
  await flush();
  assert.ok(one('[data-testid="v2-starter-mood"]').textContent.includes('炎晶兔'));
  const starterBadge = one('[data-testid="free-play-badge-starter"]');
  assert.equal(starterBadge.textContent, FREE_PLAY_BADGE_TEXT);

  // 5. Player Trainer Card modal
  const localSave = createFreshSave(0, '小星', 'M', '0001 源深镇', 'huoxintu');
  mount(OnlineTrainerCardModal, {
    targetQuwanId: localSave.quwanId,
    isAuthenticated: false,
    localSaveFallback: localSave,
    onClose: noop,
    onToast: noop,
    onVisitHome: noop,
    onChallengeDuel: noop,
    onOpenCostume: noop,
  });
  await flush();
  const cardBadge = one('[data-testid="free-play-badge-trainer-card"]');
  assert.equal(cardBadge.textContent, FREE_PLAY_BADGE_TEXT);
  assert.ok(document.body.textContent.includes('小星'));
  assert.ok(document.body.textContent.includes('战力'));
  assert.ok(document.body.textContent.includes('图鉴'));

  unmount();
});

test('first-login anti-scalp modal shows clear warning copy and dismisses via button, ESC, and backdrop click', async () => {
  let dismissed = 0;
  mount(NewAccountAntiScalpModal, {
    onDismiss: () => {
      dismissed += 1;
    },
  });
  await flush();

  const dialog = one('[data-modal="anti_scalp_notice"]');
  assert.ok(dialog.textContent.includes(ANTI_SCALP_MODAL_COPY.title));
  assert.ok(dialog.textContent.includes(FREE_PLAY_SITE_HOST));
  assert.ok(dialog.textContent.includes('闲鱼'));
  assert.ok(dialog.textContent.includes('淘宝'));
  assert.ok(dialog.textContent.includes('拼多多'));
  assert.ok(dialog.textContent.includes('申请退款并举报商家'));

  // Dismiss via primary CTA button
  const btn = one('[data-testid="anti-scalp-confirm-btn"]');
  assert.equal(btn.textContent, ANTI_SCALP_MODAL_COPY.confirmLabel);
  click(btn);
  assert.equal(dismissed, 1);

  // Dismiss via ESC key
  key('Escape');
  assert.equal(dismissed, 2);

  // Dismiss via backdrop mask click
  const mask = one('[data-v2-modal="anti_scalp_notice"]');
  click(mask);
  assert.equal(dismissed, 3);

  assert.equal(all('[data-testid="anti-scalp-close-btn"]').length, 1);
  unmount();
});
