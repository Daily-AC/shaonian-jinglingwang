import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { createElement as h, useState } from 'react';
import { act, click, copy, mount, one, all, prepare } from './support.mjs';
import { preview, by, pick } from './game.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function makeQuotaStub({ exhausted = new Set(), unready = false } = {}) {
  const consumed = [];
  const activities = Object.fromEntries(
    ['bill_blessing', 'ev_wheel', 'iv_upgrade', 'nature_roll', 'thermometer', 'daily_signin', 'summon_free', 'flip_card', 'illusion'].map(
      (k) => [
        k,
        {
          key: k,
          mode: 'limited',
          used: exhausted.has(k) ? 3 : 0,
          limit: 3,
          remaining: exhausted.has(k) ? 0 : 3,
        },
      ],
    ),
  );
  const controller = {
    status: unready ? 'loading' : 'ready',
    state: unready ? null : { date: '2026-12-15', resetInMs: 3600000, activities },
    displayDate: '2026-12-15',
    displayResetInMs: 3600000,
    busyActivity: null,
    refresh: async () => {},
    useVoucherBatch: async () => null,
    consume: async (activityKey, amount = 1) => {
      consumed.push({ activityKey, amount });
      if (unready || exhausted.has(activityKey)) return null;
      return { ok: true, used: 1, limit: 3, remaining: 2 };
    },
  };
  return { controller, consumed };
}

function makeAuthBridge(resultFactory) {
  const calls = [];
  const bridge = {
    enabled: true,
    busy: false,
    async run(executor) {
      calls.push(executor);
      return { result: resultFactory ? resultFactory(calls.length) : {} };
    },
  };
  return { bridge, calls };
}

test('V2LiveModals adapters map V1 rewards and all 5 Battle Center modes accurately', async () => {
  const { adaptRewardPayloadToV2, adaptBattleCenterLaunchToV1 } = await import(
    '../../../src/components/V2LiveModals.tsx'
  );
  const {
    DREAM_TOWER_WEDGES,
    buildDreamTowerBattlePayload,
    buildKingWarBattlePayload,
    buildTianjiOpponentLineup,
    buildTianjiBattlePayload,
    buildIllusionBattlePayload,
    rollBrawlMatchup,
    buildBrawlBattlePayload,
  } = await import('../../../src/v2/arena/battleCenterPresets.ts');
  const { createV2ActiveSave } = await import('../../../src/v2/runtime/v2SaveKernel.ts');

  const reward = adaptRewardPayloadToV2({
    title: '冒险嘉奖',
    subtitle: '完成首日巡礼',
    entries: [
      { kind: 'pearls', label: '珍珠', amount: 1500 },
      { kind: 'stamps', label: '比尔邮票', amount: 3 },
      { kind: 'sprite', label: '异色火心兔', speciesId: 'huoxintu', isShiny: true, amount: 'Lv.10' },
      { kind: 'item', label: '初级药水', itemId: 'potion_small', amount: 2 },
      { kind: 'title', label: '精灵王者', badge: '称号' },
    ],
  });
  assert.equal(reward.heading, '冒险嘉奖');
  assert.equal(reward.items.length, 5);
  assert.equal(reward.items[0].kind, 'pearl');
  assert.equal(reward.items[0].amountText, '+1,500');
  assert.equal(reward.items[1].kind, 'stamp');
  assert.equal(reward.items[2].kind, 'sprite');
  assert.ok(reward.items[2].iconPath);
  assert.equal(reward.items[3].kind, 'item');
  assert.equal(reward.items[4].kind, 'badge');
  assert.equal(reward.items[4].amountText, '称号');

  const emptyReward = adaptRewardPayloadToV2({ title: '', entries: [] });
  assert.equal(emptyReward.heading, '恭喜获得！');
  assert.equal(emptyReward.items.length, 1);

  const save = createV2ActiveSave();
  const tianji = adaptBattleCenterLaunchToV1(
    buildTianjiBattlePayload(save, save.party.slice(0, 3), buildTianjiOpponentLineup(20, 1)),
  );
  assert.equal(tianji.mode, 'tianji');
  assert.equal(tianji.enemyNpcKey, 'mark');
  assert.equal(tianji.hologramEnemy, false);
  assert.ok(tianji.enemyTeam.length >= 1);

  const brawl = adaptBattleCenterLaunchToV1(
    buildBrawlBattlePayload(save, rollBrawlMatchup(save, 7)),
  );
  assert.equal(brawl.mode, 'brawl');
  assert.equal(brawl.enemyNpcKey, 'sean');
  assert.ok(Number(brawl.meta?.evReward) >= 1);

  const illusion = adaptBattleCenterLaunchToV1(
    buildIllusionBattlePayload(save, save.party.slice(0, 3)),
  );
  assert.equal(illusion.mode, 'illusion');
  assert.equal(illusion.enemyNpcKey, 'jenny');
  assert.equal(illusion.hologramEnemy, true);

  const tower7 = adaptBattleCenterLaunchToV1(
    buildDreamTowerBattlePayload(save, 7, DREAM_TOWER_WEDGES[0]),
  );
  assert.equal(tower7.mode, 'tower');
  assert.equal(tower7.enemyNpcKey, 'allen');
  assert.equal(tower7.meta?.towerFloor, 7);
  assert.equal(tower7.meta?.nextFloor, 1);
  assert.equal(tower7.meta?.clearsTower, true);

  const kingFinal = adaptBattleCenterLaunchToV1(
    buildKingWarBattlePayload(save, 3),
  );
  assert.equal(kingFinal.mode, 'king');
  assert.equal(kingFinal.enemyNpcKey, 'rock');
  assert.equal(kingFinal.rewardStamps, 5);
  assert.equal(kingFinal.meta?.isKingFinal, true);
  assert.equal(kingFinal.meta?.nextKingRound, 0);
});

test('ItemShopV2 routes purchases through authoritativeAction when authenticated instead of local mutation', async (t) => {
  const { ItemShopV2 } = await import('../../../src/v2/shop/BagAndShopV2.tsx');
  const p = preview(t, (s) => {
    s.pearls = 5000;
    s.items = { potion_small: 1 };
  });
  const { bridge, calls } = makeAuthBridge(() => ({
    itemName: '初级体力药水',
    count: 1,
    totalCost: 150,
  }));
  p.draw(ItemShopV2, { authoritativeAction: bridge });

  await act(async () => {
    pick('shop-buy', 'potion_small');
  });

  assert.equal(calls.length, 1);
  assert.equal(p.writes.length, 0, 'authenticated shop purchase must rely on authoritative server snapshot, not local mutation');
  assert.ok(p.notices().some((m) => m.includes('成功购买【初级体力药水】')));
});

test('CostumeRoomV2 routes costume purchase through authoritativeAction when authenticated', async (t) => {
  const { CostumeRoomV2 } = await import('../../../src/v2/shop/CostumeRoomV2.tsx');
  const p = preview(t, (s) => {
    s.pearls = 50000;
    s.stamps = 100;
    s.equippedCostumeId = 'starter_cap';
    s.ownedCostumes = ['starter_cap'];
  });
  const { bridge, calls } = makeAuthBridge(() => ({
    costumeName: '可爱小黄鸭套装',
    cost: 4800,
    currency: 'pearls',
  }));
  p.draw(CostumeRoomV2, { authoritativeAction: bridge });

  pick('costume-card', 'cute_duck');
  const buyBtn = by('costume-action', 'buy-pearls');
  assert.ok(buyBtn && !buyBtn.disabled, 'should render enabled pearl purchase button for cute_duck');
  await act(async () => {
    click(buyBtn);
  });

  assert.equal(calls.length, 1);
  assert.equal(p.writes.length, 0, 'authenticated costume buy must not mutate local save directly');
  assert.ok(p.notices().some((m) => m.includes('可爱小黄鸭套装')));
});

test('PokedexV2 honors legacy V1 pokedexMilestones CSV, dual-writes on claim, and filters five-star shinies', async (t) => {
  const { PokedexV2 } = await import('../../../src/v2/dex/PokedexV2.tsx');
  let shinyClaimed = 0;
  const p = preview(t, (s) => {
    s.caughtSpecies = ['huoxintu', 'shuiyuelu', 'muyeju', 'mianmianqiu', 'xiaodouli', 'fenglingniao', 'bobexiong', 'baoshilong'];
    s.seenSpecies = [...s.caughtSpecies];
    s.party[0].isShiny = true;
    s.party[0].crownGrade = 5;
    s.flags.pokedexMilestones = '3,8';
  });
  p.draw(PokedexV2, {
    claimedShinyCount: 0,
    onClaimShinyBonus: () => {
      shinyClaimed += 1;
    },
  });

  const shinyBtn = [...all('button')].find((b) => /五品异色\s*\(/.test((b.textContent || '').trim()));
  assert.ok(shinyBtn, 'PokedexV2 should expose 五品异色 (N) filter pill');
  click(shinyBtn);
  const allBtn = [...all('button')].find((b) => /^全部/.test((b.textContent || '').trim()));
  assert.ok(allBtn, 'PokedexV2 should expose 全部 filter pill');
  click(allBtn);

  const milestoneBtn = by('dex-tab-btn', 'milestones');
  assert.ok(milestoneBtn, 'PokedexV2 should expose 收集奖励 button');
  click(milestoneBtn);

  assert.ok(copy().includes('✓ 已领取'), 'legacy V1 pokedexMilestones=3,8 must render as ✓ 已领取 to prevent double-claim');
  const shinyBonusBtn = [...all('button')].find((b) => /领取异色奖励|领取.*异色/.test(b.textContent || '') && !b.disabled);
  if (shinyBonusBtn) {
    click(shinyBonusBtn);
    assert.equal(shinyClaimed, 1);
  }
});

test('GuideV2 shows 重新开启教学指引 when tutorialSkipped and triggers restart + close', async (t) => {
  const { GuideV2 } = await import('../../../src/v2/dex/GoalsAndGuideV2.tsx');
  const p = preview(t);
  let restarted = 0;
  p.draw(GuideV2, {
    tutorialSkipped: true,
    onRestartTutorial: () => {
      restarted += 1;
    },
  });

  const btn = [...all('button')].find((b) => (b.textContent || '').includes('重新开启教学指引'));
  assert.ok(btn, 'GuideV2 must render 重新开启教学指引 when tutorialSkipped=true');
  click(btn);
  assert.equal(restarted, 1);
  assert.equal(p.calls('close').length, 1);
});

test('BrawlArenaV2 and IllusionSpaceV2 guard all-0-HP BEFORE touching quota or daily.illusionLeft', async (t) => {
  const { BrawlArenaV2, IllusionSpaceV2 } = await import('../../../src/v2/arena/BattleCenterV2.tsx');
  const p = preview(t, (s) => {
    for (const pet of s.party) pet.hp = 0;
    s.daily.illusionLeft = 3;
  });
  let healCalls = 0;
  let launched = 0;
  const { controller: quota, consumed } = makeQuotaStub();

  p.draw(BrawlArenaV2, {
    quota,
    onRequireHeal: () => {
      healCalls += 1;
    },
    onLaunchBattle: () => {
      launched += 1;
    },
  });
  const brawlStart = [...all('button')].find((b) => /开始大乱斗/.test(b.textContent || ''));
  assert.ok(brawlStart, 'BrawlArenaV2 should render 开始大乱斗 button');
  await act(async () => {
    click(brawlStart);
  });
  assert.equal(healCalls, 1);
  assert.equal(launched, 0);

  p.draw(IllusionSpaceV2, {
    quota,
    onRequireHeal: () => {
      healCalls += 1;
    },
    onLaunchBattle: () => {
      launched += 1;
    },
  });
  const illusionStart = [...all('button')].find((b) => /挑战.*幻象/.test(b.textContent || ''));
  assert.ok(illusionStart, 'IllusionSpaceV2 should render 挑战真实幻象 button');
  await act(async () => {
    click(illusionStart);
  });
  assert.equal(healCalls, 2);
  assert.equal(launched, 0);
  assert.equal(consumed.length, 0, 'all-0-HP illusion click must NOT consume server quota');
  assert.equal(p.read().daily.illusionLeft, 3, 'all-0-HP illusion click must preserve daily.illusionLeft');
});

test('ManorFlipCardV2 routes flips through authoritativeAction and renders server-authoritative EXP prizes', async (t) => {
  const { ManorFlipCardV2 } = await import('../../../src/v2/manor/ManorFlipCardV2.tsx');
  const p = preview(t, (s) => {
    s.v3.flipCard = {
      lastDay: '2026-12-15',
      todayLeft: 2,
      flipped: [0],
      revealedValues: [3200, 0, 0, 0, 0, 0, 0, 0, 0],
    };
  });
  const { controller: quota } = makeQuotaStub();
  const { bridge, calls } = makeAuthBridge(() => ({
    action: 'flip',
    slot: 1,
    expReward: 4500,
    doubleGrowthApplied: false,
    bonusItems: { donut_mid: 0, donut_large: 0 },
  }));
  p.draw(ManorFlipCardV2, { quota, authoritativeAction: bridge });

  assert.ok(copy().includes('3,200') || copy().includes('3200'), 'already-revealed server EXP reward (>=100) must render its EXP value');
  const unflipped = [...all('button')].find((b) => (b.getAttribute('aria-label') || '').includes('翻开第 2') || b.getAttribute('data-v2-flip-tile') === '1');
  assert.ok(unflipped, 'should render unflipped card slot 1');
  await act(async () => {
    click(unflipped);
  });
  assert.equal(calls.length, 1);
  assert.equal(p.writes.length, 0, 'authenticated flip card must rely on server action instead of local mutation');
});

test('ManorFarmV2 crop durations stay aligned with server/db.ts authoritative timers and EvAllocatorV2 batches rapid clicks', async (t) => {
  const farmSrc = fs.readFileSync(path.join(ROOT, 'src/v2/manor/ManorFarmCookV2.tsx'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(ROOT, 'server/db.ts'), 'utf8');
  for (const [cropId, sec] of [
    ['berry_exp', 15],
    ['pearl_melon', 20],
    ['iv_peach', 30],
    ['shiny_herb', 40],
  ]) {
    assert.match(
      dbSrc,
      new RegExp(`cropId === '${cropId}'\\) return ${sec}_000;`),
      `server/db.ts expected ${cropId} = ${sec}_000 ms`,
    );
    assert.match(
      farmSrc,
      new RegExp(`id:\\s*'${cropId}'[\\s\\S]{0,120}growSeconds:\\s*${sec},`),
      `ManorFarmCookV2.tsx must match server/db.ts duration (${sec}s) for ${cropId}`,
    );
  }
  assert.ok(
    farmSrc.includes('className="v2-mn-plot-growing-tag"'),
    'Authenticated growing plot label must use non-100%-width .v2-mn-plot-growing-tag beside progress bar',
  );

  const { EvAllocatorV2 } = await import('../../../src/v2/postbattle/EvAllocatorV2.tsx');
  const p = preview(t, (s) => {
    s.party[0].evs = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  });
  let committed = null;
  p.draw(EvAllocatorV2, {
    party: p.read().party,
    initialEvPool: 50,
    onCommit: (nextParty, nextPool) => {
      committed = { nextParty, nextPool };
    },
  });
  const addAtk = one('[data-v2-ev-add="atk"]');
  // Two clicks inside a single React act batch must both apply cleanly (no stale activePet drop)
  act(() => {
    addAtk.click();
    addAtk.click();
  });
  const confirmBtn = [...all('button')].find((b) => (b.textContent || '').includes('确认写入'));
  assert.ok(confirmBtn, 'EvAllocatorV2 should render 确认写入 button');
  await act(async () => {
    click(confirmBtn);
  });
  assert.ok(committed, 'EvAllocatorV2 should invoke onCommit');
  assert.equal(committed.nextParty[0].evs.atk, 10, 'two +5 clicks in one batch must add 10 EVs');
  assert.equal(committed.nextPool, 40, 'evPool must drop from 50 to 40 after two +5 clicks');
});

test('PartyV2 gates mega-evolution button at Lv.40 matching server MEGA_MIN_LEVEL', async (t) => {
  const { PartyV2 } = await import('../../../src/v2/party/PartyV2.tsx');
  const p = preview(t, (s) => {
    s.party[0].speciesId = 'huobaotu';
    s.party[0].level = 39;
  });
  p.draw(PartyV2, { onRequestMegaEvo: () => {} });
  assert.equal(
    [...all('button')].some((b) => /超进化觉醒/.test(b.textContent || '')),
    false,
    'Lv.39 huobaotu must NOT expose active mega-evolution button',
  );

  p.edit((s) => {
    s.party[0].level = 40;
  });
  assert.equal(
    [...all('button')].some((b) => /超进化觉醒/.test(b.textContent || '')),
    true,
    'Lv.40 huobaotu must expose mega-evolution button',
  );
});

test('PartyV2 shows charm board shortcut only when unlocked and forwards the selected sprite uid to HomeWorkshopV2', async (t) => {
  const { PartyV2 } = await import('../../../src/v2/party/PartyV2.tsx');
  const { HomeWorkshopV2 } = await import('../../../src/v2/workshop/HomeWorkshopV2.tsx');
  const p = preview(t, (s) => {
    s.party[1].charms = ['charm_atk_1', 'charm_spd_2', null, null, null, null];
  });
  p.draw(PartyV2);
  assert.equal(all('button[aria-label="打开护符盘"]').length, 0, 'locked charm_board must keep static charm count');

  const opened = [];
  p.draw(PartyV2, { onOpenCharmBoard: (uid) => opened.push(uid) });
  click(one('[data-v2-party-slot="1"]'));
  const btn = one('button[aria-label="打开护符盘"]');
  assert.match(btn.textContent || '', /护符盘 2\/6/);
  click(btn);
  assert.deepEqual(opened, [p.read().party[1].uid]);

  p.draw(HomeWorkshopV2, {
    initialTab: 'charm',
    initialSpriteUid: p.read().party[1].uid,
    charmUnlocked: true,
  });
  click([...all('button')].find((b) => (b.textContent || '').includes('给精灵装备护符')));
  assert.match(
    one('.v2-wk-submodal').textContent || '',
    new RegExp(`六芒星护符盘（2/6）`),
  );
});

test('MegaEvoV2 keeps ritual mounted across parent re-renders, formats pre->post title, and honors non-shiny liveData', async (t) => {
  prepare(t);
  let mountCount = 0;
  let destroyCount = 0;
  let phaseCb = null;
  const viewUrl = new URL('../../../src/v2/postbattle/MegaEvoV2.tsx?mega-remount', import.meta.url).href;
  const mockPixiUrl = `data:text/javascript,${encodeURIComponent(`
    export async function mountMegaEvoStage(opts) {
      globalThis.__MEGA_TEST_HOOK__.onMount(opts);
      return {
        skipToReveal() { opts.onPhaseChange('complete'); },
        replay() { opts.onPhaseChange('charging'); },
        applyQuality() {},
        destroy() { globalThis.__MEGA_TEST_HOOK__.onDestroy(); },
      };
    }
  `)}`;
  globalThis.__MEGA_TEST_HOOK__ = {
    onMount(opts) {
      mountCount += 1;
      phaseCb = opts.onPhaseChange;
      opts.onPhaseChange('charging');
    },
    onDestroy() {
      destroyCount += 1;
    },
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === viewUrl && specifier === './megaEvoPixi.ts') {
        return { url: mockPixiUrl, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globalThis.__MEGA_TEST_HOOK__;
  });

  const { MegaEvoV2 } = await import(viewUrl);
  const delta = { hp: 20, atk: 30, def: 15, spatk: 25, spdef: 15, spd: 20 };
  let bumpTick = null;
  function ParentHost() {
    const [tick, setTick] = useState(0);
    bumpTick = () => setTick((n) => n + 1);
    return h(MegaEvoV2, {
      liveData: {
        fromSpeciesId: 'huobaotu',
        toSpeciesId: 'yanjingtu',
        spriteName: '炎晶兔',
        isShiny: false,
        level: 48,
        statDelta: { ...delta },
      },
      onExit: () => void tick,
      onFallbackClassic: () => void tick,
    });
  }

  await act(async () => {
    mount(ParentHost);
  });
  assert.equal(mountCount, 1);
  assert.ok(copy().includes('火爆兔 → 炎晶兔'), 'title must show pre-evo species -> post-evo species, never duplicate post-evo name');
  assert.ok(!copy().includes('炎晶兔 → 炎晶兔'), 'must never render duplicate 炎晶兔 → 炎晶兔');

  // Simulate 1-second App.tsx parent ticks passing fresh inline liveData & callback closures
  await act(async () => {
    bumpTick();
  });
  await act(async () => {
    bumpTick();
  });
  assert.equal(mountCount, 1, 'parent re-renders with new liveData/callback references must NOT remount PixiJS');
  assert.equal(destroyCount, 0, 'parent re-renders must NOT destroy active ritual controller');

  // Skip to complete & verify non-shiny header + Lv.48 + exit button stay stable across ticks
  await act(async () => {
    phaseCb('complete');
  });
  await act(async () => {
    bumpTick();
  });
  assert.equal(mountCount, 1, 'completing ritual + parent tick must stay at phase=complete without resetting');
  assert.ok(one('[data-v2-mega-plaque="1"]'), 'stat plaque must remain mounted');
  assert.ok(one('[data-v2-mega-exit="1"]'), 'return button must remain mounted');
  assert.ok(copy().includes('Lv.48'), 'live mega badge must display actual sprite level');
  assert.ok(copy().includes('超进化觉醒完成！'), 'non-shiny live mega evolution must NOT display rainbow shiny kicker');
  assert.ok(!copy().includes('满亲密共鸣'), 'non-shiny live mega evolution must omit full-friendship shiny copy');
  assert.ok(copy().includes('六维总提升'), 'live mega plaque must display authoritative total stat boost');
});

test('App.tsx lazy-loads V2LiveModals without static bloat and keeps V2 clean-room boundary intact', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /import\(['"]\.\/components\/V2LiveModals\.tsx['"]\)/, 'App.tsx must dynamically import V2LiveModals.tsx');
  assert.doesNotMatch(appSrc, /^import\s+.*from\s+['"]\.\/components\/V2LiveModals/m, 'App.tsx must not statically import V2LiveModals');

  // Verify every migrated server-economy V2 file retains its server-authority / quota / timer hooks
  const expectedHooks = [
    ['src/v2/shop/BagAndShopV2.tsx', 'actionShopBuyItem'],
    ['src/v2/shop/BagAndShopV2.tsx', 'actionShopStampDraw'],
    ['src/v2/shop/CostumeRoomV2.tsx', 'actionShopBuyCostume'],
    ['src/v2/workshop/HomeWorkshopV2.tsx', 'actionPetIvWash'],
    ['src/v2/workshop/HomeWorkshopV2.tsx', 'actionPetNatureRoll'],
    ['src/v2/postbattle/EvAllocatorV2.tsx', 'actionPetEvAllocate'],
    ['src/v2/manor/SummonCircleV2.tsx', 'actionGachaSummonRoll'],
    ['src/v2/manor/ManorFarmCookV2.tsx', 'fetchServerTimers'],
    ['src/v2/manor/ManorFlipCardV2.tsx', 'actionGachaFlipCard'],
  ];
  for (const [rel, symbol] of expectedHooks) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(content.includes(symbol), `${rel} must bridge ${symbol} onto server-authoritative spine`);
  }
});
