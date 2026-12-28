import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COSTUMES, COSTUMES_BY_ID, QUWAN_TIMES_ISSUES } from '../../../src/data/world.ts';
import { calcStats, createSpriteInstance } from '../../../src/engine/core.ts';
import { ensureV3State } from '../../../src/engine/save.ts';
import {
  COSTUME_PVE_ONLY_RULE_COPY,
  CostumeRoomV2,
  hasCostumeStatBonus,
} from '../../../src/v2/shop/CostumeRoomV2.tsx';
import { PVP_MODE_COPY, TOWN_MIRROR_SPAR_RULE_COPY } from '../../../src/features/pvp/pvpCopy.ts';
import { OnlineTrainerCardModal } from '../../../src/components/SocialModals.tsx';
import { PartyV2 } from '../../../src/v2/party/PartyV2.tsx';
import { validateRoster } from '../../../server/pvp/roster.ts';
import { buildTownMirrorSparParty } from '../../../server/pvp/mirrorRoster.ts';
import { all, click, mount, one, unmount } from '../dom.mjs';
import { button, choose, fresh, game, tick } from '../menus/kit.mjs';
import { preview, pick } from '../v2/game.mjs';
import { environment } from '../battle/fixture.mjs';
import { rig } from './bench.mjs';

test('CostumeRoomV2 explains adventure-only costume stat scope without bloating rack cards or emitting empty parens', (t) => {
  assert.equal(hasCostumeStatBonus(undefined), false);
  assert.equal(hasCostumeStatBonus({}), false);
  assert.equal(hasCostumeStatBonus({ hpPct: 0, atkPct: 0 }), false);
  assert.equal(hasCostumeStatBonus(COSTUMES_BY_ID.king_crown.bonus), true);

  const p = preview(t, (save) => {
    save.equippedCostumeId = 'king_crown';
    save.ownedCostumes = ['starter_cap', 'king_crown'];
    save.pearls = 50000;
    save.stamps = 20;
  });
  p.draw(CostumeRoomV2, { initialPreviewId: 'king_crown' });

  const scopeEl = one('[data-v2-costume-scope="true"]');
  assert.equal(scopeEl.textContent?.trim(), COSTUME_PVE_ONLY_RULE_COPY);
  assert.match(scopeEl.textContent ?? '', /仅在冒险/);
  assert.match(scopeEl.textContent ?? '', /不带入竞技场与各类切磋/);

  // Rack cards remain compact and never duplicate the full rule sentence on each card.
  const cards = all('[data-v2-costume-card]');
  assert.equal(cards.length, COSTUMES.length);
  for (const cardEl of cards) {
    assert.equal(cardEl.textContent?.includes('不带入竞技场'), false);
    assert.equal(cardEl.textContent?.includes('（）'), false);
  }

  // Equipping another owned costume mentions 仅冒险生效 without empty parentheses.
  pick('costume-card', 'starter_cap');
  pick('costume-action', 'equip');
  const equipNotice = p.notices().at(-1) ?? '';
  assert.match(equipNotice, /仅冒险生效/);
  assert.equal(equipNotice.includes('（）'), false);

  // Catalog copy stays aligned with adventure-only stat bonus and zero developer jargon.
  assert.match(COSTUMES_BY_ID.king_crown.description, /冒险/);
  const fashionIssue = QUWAN_TIMES_ISSUES.find((it) => it.issueNo === 7);
  assert.ok(fashionIssue);
  assert.match(fashionIssue.newsItems[0], /冒险战斗/);
  for (const line of [
    COSTUME_PVE_ONLY_RULE_COPY,
    COSTUMES_BY_ID.king_crown.description,
    fashionIssue.newsItems[0],
  ]) {
    assert.doesNotMatch(line, /\bPvE\b|\bPvP\b|原版|实机/i);
  }
});

test('PvpArenaModal and PVP_MODE_COPY display costume-exclusion rules on arena gate and friend room drawer', async (t) => {
  assert.match(PVP_MODE_COPY.ranked_fair.summary, /不计护符与时装加成/);
  assert.match(PVP_MODE_COPY.ranked_fair.ruleLine, /不计护符与时装加成/);
  assert.match(PVP_MODE_COPY.casual_free.summary, /不计时装加成/);
  assert.match(PVP_MODE_COPY.casual_free.ruleLine, /不计时装加成/);

  const ui = rig(t);
  ui.show();
  await tick();

  // Default mode: ranked_fair
  const rankedRule = one('[data-pvp-mode-rule="ranked_fair"]');
  assert.equal(rankedRule.textContent?.trim(), PVP_MODE_COPY.ranked_fair.ruleLine);

  // Switch to casual_free (自由友谊 · 随身队)
  click(one('button.gate-mode'));
  const casualRule = one('[data-pvp-mode-rule="casual_free"]');
  assert.equal(casualRule.textContent?.trim(), PVP_MODE_COPY.casual_free.ruleLine);
  assert.match(casualRule.textContent ?? '', /不计时装加成/);

  // Open Friend Room drawer and confirm rule line tracks casual_free
  choose('好友房');
  const drawerRule = one('[data-pvp-drawer-rule="casual_free"]');
  assert.equal(drawerRule.textContent?.trim(), PVP_MODE_COPY.casual_free.ruleLine);
});

test('OnlineTrainerCardModal explains original-level mirror spar excludes costume bonuses before entering battle', async (t) => {
  const p = game(t, fresh());
  const sparCalls = [];
  const cardPayload = {
    ok: true,
    card: {
      quwanId: '30000099',
      nickname: '留影试炼官',
      gender: 'F',
      costumeId: 'king_crown',
      starterId: 'boboxiong',
      followerSpeciesId: 'boboxiong',
      followerShiny: false,
      badgeCount: 4,
      caughtCount: 30,
      totalPower: 8200,
      highestLevel: 100,
      dreamTowerFloor: 20,
      honorLevel: 3,
      honorPoints: 260,
      serverName: '0002 扇贝镇',
      online: false,
      currentMapId: null,
      lastActiveAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
      allowTownMirror: true,
      friendshipStatus: 'none',
      partyPreview: [
        { speciesId: 'boboxiong', nickname: '波波熊', level: 100, crownGrade: 5, isShiny: false },
      ],
    },
  };

  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => cardPayload,
    text: async () => JSON.stringify(cardPayload),
  }));

  p.open(OnlineTrainerCardModal, {
    targetQuwanId: '30000099',
    fallbackNickname: '留影试炼官',
    isAuthenticated: true,
    onClose: p.action('close'),
    onToast: p.action('toast'),
    onVisitHome: p.action('visit'),
    onChallengeDuel: p.action('duel'),
    onSparOfflineMirror: (target) => sparCalls.push(target),
  });
  await tick();
  await tick();

  assert.equal(all('[data-mirror-spar-rule="true"]').length, 0);
  choose('与留影切磋');

  const ruleNote = one('[data-mirror-spar-rule="true"]');
  assert.equal(ruleNote.textContent?.trim(), TOWN_MIRROR_SPAR_RULE_COPY);
  assert.match(ruleNote.textContent ?? '', /原等级切磋按原等级与养成面板对战，不计时装加成/);
  assert.ok(button('公平 100 级同步（推荐）'));
  assert.ok(button('原等级切磋'));

  // Cancel restores main trainer card actions cleanly
  choose('取消');
  assert.equal(all('[data-mirror-spar-rule="true"]').length, 0);
  assert.ok(button('与留影切磋'));
  assert.ok(button('加为好友'));
  assert.ok(button('参观小屋'));

  // Re-open and launch original-level spar
  choose('与留影切磋');
  choose('原等级切磋');
  assert.deepEqual(sparCalls, [{ quwanId: '30000099', nickname: '留影试炼官', rule: 'original' }]);
  assert.equal(all('[data-mirror-spar-rule="true"]').length, 0);
});

test('PartyV2 CP breakdown labels costume bonus as 仅冒险 in both equipped and unequipped states with no empty parens', (t) => {
  environment(t);
  t.after(() => unmount());

  for (const costumeId of ['king_crown', '']) {
    const save = fresh();
    save.equippedCostumeId = costumeId;
    save.ownedCostumes = costumeId ? ['starter_cap', costumeId] : ['starter_cap'];
    mount(PartyV2, {
      save: ensureV3State(save),
      onUpdateSave: () => {},
      onToast: () => {},
      onClose: () => {},
    });

    click(one('[data-v2-cp-info-toggle="true"]'));
    const popText = one('[data-v2-cp-breakdown="true"]').textContent ?? '';
    assert.match(popText, /穿着时装（仅冒险）/);
    assert.equal(popText.includes('（）'), false);
    if (costumeId === 'king_crown') {
      assert.match(popText, /王者金冠披风/);
      assert.match(popText, /HP\/攻\/特攻\/速 \+8% · 双防 \+6%/);
    } else {
      assert.match(popText, /当前未穿戴属性时装/);
    }
    unmount();
  }
});

test('PvE vs PvP/mirror combat stat invariant stays untouched: costume applies in PvE only, never in casual_free or town mirror original', () => {
  const pet = createSpriteInstance('boboxiong', 100, {
    gender: 'M',
    crownTarget: 5,
    nature: '固执',
  });
  pet.evs = { hp: 255, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 0 };

  const bareStats = calcStats(pet);
  const pveKingStats = calcStats(pet, COSTUMES_BY_ID.king_crown.bonus);
  assert.equal(pveKingStats.hp, Math.floor(bareStats.hp * 1.08));
  assert.ok(pveKingStats.hp > bareStats.hp);

  const casualCheck = validateRoster([pet], 'casual_free');
  assert.equal(casualCheck.ok, true);
  assert.equal(casualCheck.normalizedParty[0].hp, bareStats.hp);

  const mirrorRes = buildTownMirrorSparParty({
    targetParty: [pet],
    targetNickname: '测试留影',
    rule: 'original',
    humanRating: 1000,
    rng: () => 0.5,
  });
  assert.equal(mirrorRes.party.length, 1);
  assert.equal(mirrorRes.party[0].hp, bareStats.hp);
});
