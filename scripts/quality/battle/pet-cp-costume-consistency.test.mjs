import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { act, all, click, mount, one, unmount } from '../dom.mjs';
import { environment } from './fixture.mjs';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import {
  calcPetCp,
  calcStats,
  calcTrainerCpBreakdown,
  createSpriteInstance,
  evolveSprite,
} from '../../../src/engine/core.ts';
import { createFreshSave, ensureV3State } from '../../../src/engine/save.ts';
import { PartyV2 } from '../../../src/v2/party/PartyV2.tsx';
import { EvAllocatorV2 } from '../../../src/v2/postbattle/EvAllocatorV2.tsx';
import { BattleDefeatPlate, BattleVictoryPlate } from '../../../src/v2/postbattle/BattleSettlementV2.tsx';
import { buildDefeatSummary, cloneSpriteInstance } from '../../../src/v2/postbattle/postBattleTypes.ts';

function makeCostumeSave(costumeId) {
  const save = createFreshSave(0, '小武', 'M', '绿茵服', 'huoxintu');
  const hero = createSpriteInstance('huobaotu', 50, {
    gender: 'M',
    isStarter: true,
    crownTarget: 5,
    nature: '固执Ⅱ',
  });
  hero.isShiny = true;
  hero.evs = { hp: 40, atk: 180, def: 10, spatk: 0, spdef: 10, spd: 120 };
  hero.charms = ['charm_atk_1', 'charm_hp_1'];

  const mate = createSpriteInstance('shuiyuehu', 48, {
    gender: 'F',
    crownTarget: 4,
    nature: '温和',
  });
  save.party = [hero, mate];
  save.equippedCostumeId = costumeId;
  save.ownedCostumes = costumeId ? ['starter_cap', costumeId] : ['starter_cap'];
  return save;
}

test('#114: PartyV2 / EvAllocatorV2 / BattleVictoryPlate / BattleDefeatPlate render identical CP & 6-stats with and without costume', (t) => {
  environment(t);
  t.after(() => unmount());

  for (const costumeId of ['king_crown', '']) {
    const save = makeCostumeSave(costumeId);
    const bonus = costumeId ? COSTUMES_BY_ID[costumeId]?.bonus : undefined;
    const hero = save.party[0];
    const expectedCp = calcPetCp(hero, bonus);
    const expectedStats = calcStats(hero, bonus);
    const expectedPartyCp = calcTrainerCpBreakdown(save).partyCp;

    // 1. PartyV2
    mount(PartyV2, {
      save: ensureV3State(save),
      onUpdateSave: () => {},
      onToast: () => {},
      onClose: () => {},
    });
    assert.equal(one('.v2-pt-cp-val').textContent.trim(), String(expectedCp));
    unmount();

    // 2. EvAllocatorV2
    mount(EvAllocatorV2, {
      party: save.party,
      initialEvPool: 50,
      costumeBonus: bonus,
      onClose: () => {},
    });
    assert.equal(one('.v2-pb-ev-cp-val').textContent.trim(), String(expectedCp));
    const statValues = Object.fromEntries(
      all('.v2-pb-live-stat-cell').map((cell) => [
        cell.querySelector('.v2-pb-live-stat-name')?.textContent?.trim(),
        Number(cell.querySelector('.v2-pb-live-stat-val')?.textContent?.trim()),
      ]),
    );
    assert.deepEqual(statValues, {
      防御: expectedStats.def,
      特防: expectedStats.spdef,
      攻击: expectedStats.atk,
      特攻: expectedStats.spatk,
      体力: expectedStats.hp,
      速度: expectedStats.spd,
    });
    unmount();

    // 3. BattleVictoryPlate (expGained=0 so afterPet equals hero)
    mount(BattleVictoryPlate, {
      summary: {
        kind: 'victory',
        heroPet: cloneSpriteInstance(hero),
        enemyName: '草晶兽',
        expGained: 0,
        pearlsGained: 120,
        evPoolGained: 20,
        levelUp: null,
        costumeBonus: bonus,
      },
      onContinue: () => {},
    });
    assert.match(one('.v2-pb-board-sub').textContent ?? '', new RegExp(`当前战力\\s*${expectedCp}`));
    unmount();

    // 4. BattleDefeatPlate
    const enemy = createSpriteInstance('caojingshou', 55, { gender: 'M', crownTarget: 4 });
    const defeatSummary = buildDefeatSummary(enemy, save.party, bonus);
    mount(BattleDefeatPlate, {
      summary: defeatSummary,
      onReturn: () => {},
    });
    assert.equal(one('.v2-pb-cp-value').textContent.trim(), String(expectedPartyCp));
    unmount();
  }
});

test('#114: MegaEvoV2 includes costumeBonus in pre/post CP readout when rendering standalone preview', async (t) => {
  environment(t);
  t.after(() => unmount());

  const viewUrl = new URL('../../../src/v2/postbattle/MegaEvoV2.tsx?cp-costume', import.meta.url).href;
  const mockPixiUrl = `data:text/javascript,${encodeURIComponent(`
    export async function mountMegaEvoStage(opts) {
      opts.onPhaseChange('complete');
      return {
        skipToReveal() { opts.onPhaseChange('complete'); },
        replay() { opts.onPhaseChange('charging'); },
        applyQuality() {},
        destroy() {},
      };
    }
  `)}`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === viewUrl && specifier === './megaEvoPixi.ts') {
        return { url: mockPixiUrl, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());

  const { MegaEvoV2 } = await import(viewUrl);
  const kingBonus = COSTUMES_BY_ID.king_crown.bonus;
  const inst = createSpriteInstance('huobaotu', 44, {
    gender: 'M',
    isStarter: true,
    crownTarget: 4,
    nature: '固执',
  });
  inst.friendship = 5;
  const expectedBefore = calcPetCp(inst, kingBonus);
  evolveSprite(inst, 'yanjingtu', kingBonus);
  const expectedAfter = calcPetCp(inst, kingBonus);

  await act(async () => {
    mount(MegaEvoV2, {
      initialCandidateId: 'huobaotu_mega',
      costumeBonus: kingBonus,
      onExit: () => {},
    });
  });
  const cpJumpText = one('.v2-pb-mega-cp-jump').textContent ?? '';
  assert.match(cpJumpText, new RegExp(String(expectedBefore)));
  assert.match(cpJumpText, new RegExp(String(expectedAfter)));
});

test('#114: PartyV2 CP breakdown popover toggles on click, displays costume/crown/shiny/gender details, and dismisses on second click or outside pointerdown', (t) => {
  environment(t);
  t.after(() => unmount());

  const save = makeCostumeSave('king_crown');
  const hero = save.party[0];
  const expectedCp = calcPetCp(hero, COSTUMES_BY_ID.king_crown.bonus);

  mount(PartyV2, {
    save: ensureV3State(save),
    onUpdateSave: () => {},
    onToast: () => {},
    onClose: () => {},
  });

  assert.equal(all('[data-v2-cp-breakdown="true"]').length, 0);

  const toggle = one('[data-v2-cp-info-toggle="true"]');
  click(toggle);

  const pop = one('[data-v2-cp-breakdown="true"]');
  const popText = pop.textContent ?? '';
  assert.match(popText, new RegExp(String(expectedCp)));
  assert.match(popText, /王者金冠披风/);
  assert.match(popText, /5品皇冠/);
  assert.match(popText, /异色觉醒/);
  assert.match(popText, /雄性除速度外 5 项能力各 \+1/);

  // Clicking toggle a second time closes it
  click(toggle);
  assert.equal(all('[data-v2-cp-breakdown="true"]').length, 0);

  // Opening again and clicking outside closes it
  click(toggle);
  assert.equal(all('[data-v2-cp-breakdown="true"]').length, 1);
  act(() => {
    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  });
  assert.equal(all('[data-v2-cp-breakdown="true"]').length, 0);
});
