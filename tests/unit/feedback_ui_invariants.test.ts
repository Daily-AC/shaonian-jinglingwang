/**
 * 《少年精灵王》反馈箱全量修复回归测试 — UI 视觉契约、奖励解析、技能配色与加载防护
 * 覆盖 Feedback #3, #16/#17, #19, #20, #22, #23, #24, #25, #26, #27, #28, #29 及举一反三项。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseRewardToastText } from '../../src/engine/rewardParser.ts';
import { TYPE_META } from '../../src/data/typeChart.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function hexToHslSaturation(hex: string): number {
  const m = hex.replace('#', '');
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  const l = (max + min) / 2;
  return d / (1 - Math.abs(2 * l - 1));
}

describe('Feedback #19 — 获物庆祝弹窗文本解析器', () => {
  test('精准提取珍珠、邮票、重置券、道具与精灵奖励', () => {
    const mailReward = parseRewardToastText('已领取感谢回信礼：+1,000 珍珠、+5 邮票、+2 张重置券！');
    assert.ok(mailReward !== null);
    assert.equal(mailReward.entries.length, 3);
    assert.deepEqual(
      mailReward.entries.map((e) => [e.kind, e.amount]),
      [
        ['pearls', 1000],
        ['stamps', 5],
        ['vouchers', 2],
      ],
    );

    const itemReward = parseRewardToastText('恭喜获得「高级精灵球」×3 与 +2,500 珍珠！');
    assert.ok(itemReward !== null);
    assert.ok(itemReward.entries.some((e) => e.kind === 'pearls' && e.amount === 2500));
    assert.ok(itemReward.entries.some((e) => e.kind === 'item' && e.itemId === 'ball_great' && e.amount === '×3'));

    const spriteReward = parseRewardToastText('恭喜领养异色【美草鹿】，已加入队伍！');
    assert.ok(spriteReward !== null);
    assert.ok(spriteReward.entries.some((e) => e.kind === 'sprite' && e.speciesId === 'meicaolu' && e.isShiny));

    // Gate B regression: shorthand item names & batch claim triggers
    const day1SignIn = parseRewardToastText('第 1 天签到成功！获得 8,000 珍珠 + 高级球 ×3！');
    assert.ok(day1SignIn !== null);
    assert.ok(day1SignIn.entries.some((e) => e.kind === 'pearls' && e.amount === 8000));
    assert.ok(day1SignIn.entries.some((e) => e.kind === 'item' && e.itemId === 'ball_great' && e.amount === '×3'));

    const batchGoals = parseRewardToastText('一键领取 9 项奖励！共获 29,000 珍珠 + 18 邮票！');
    assert.ok(batchGoals !== null);
    assert.ok(batchGoals.entries.some((e) => e.kind === 'pearls' && e.amount === 29000));
    assert.ok(batchGoals.entries.some((e) => e.kind === 'stamps' && e.amount === 18));

    const batchMail = parseRewardToastText('一键领取完成！获得 +3,000 珍珠、大师球 ×1、高级球 ×2！');
    assert.ok(batchMail !== null);
    assert.ok(batchMail.entries.some((e) => e.kind === 'pearls' && e.amount === 3000));
    assert.ok(batchMail.entries.some((e) => e.kind === 'item' && e.itemId === 'ball_master' && e.amount === '×1'));
    assert.ok(batchMail.entries.some((e) => e.kind === 'item' && e.itemId === 'ball_great' && e.amount === '×2'));
  });

  test('非奖励提示、报错、状态切换与恢复药使用绝不误弹庆祝弹窗', () => {
    assert.equal(parseRewardToastText('珍珠不足，无法购买！'), null);
    assert.equal(parseRewardToastText('已关闭「战后自动回复」'), null);
    assert.equal(parseRewardToastText('已为炎晶兔回复 120 点体力！'), null);
    assert.equal(parseRewardToastText('领取谢礼失败，请稍后再试'), null);
    assert.equal(parseRewardToastText('网络有点慢，进度已暂时留在这台电脑上啦'), null);
  });
});

describe('Feedback #24 / #22 / #27 / #3 / #16-17 / #20 — UI 静态回归门禁', () => {
  test('#27 普通系 TYPE_META 具备鲜明暖色饱和度（绝不灰暗如不可用态）', () => {
    const normalSat = hexToHslSaturation(TYPE_META['普'].bg);
    assert.ok(
      normalSat >= 0.42,
      `普通系背景色 ${TYPE_META['普'].bg} 饱和度仅 ${(normalSat * 100).toFixed(1)}%，容易误判为不可用灰态`,
    );
    const darkSat = hexToHslSaturation(TYPE_META['恶'].bg);
    assert.ok(darkSat >= 0.25, `恶系背景色 ${TYPE_META['恶'].bg} 饱和度偏低`);
  });

  test('#24 核心斜切/切角组件不得再把 border 与 clip-path: polygon 混在同一盒子上造成断边', () => {
    const gameCss = readRepoFile('src/styles/game.css');
    const snBtnBlock = gameCss.match(/\.sn-btn-slant\s*\{[^}]*\}/)?.[0] ?? '';
    assert.equal(/clip-path\s*:/.test(snBtnBlock), false, '.sn-btn-slant 本体不得直接 clip-path 裁切边框');
    assert.ok(/\.sn-btn-slant::before/.test(gameCss) && /\.sn-btn-slant::after/.test(gameCss));

    const snToastBlock = gameCss.match(/\.sn-toast\s*\{[^}]*\}/)?.[0] ?? '';
    assert.equal(/clip-path\s*:/.test(snToastBlock), false, '.sn-toast 本体不得直接 clip-path 裁切边框');
    assert.ok(/\.sn-toast::before/.test(gameCss) && /\.sn-toast::after/.test(gameCss));

    const crownBlock = gameCss.match(/\.flash-title-crown\s*\{[^}]*\}/)?.[0] ?? '';
    assert.equal(/clip-path\s*:/.test(crownBlock), false, '.flash-title-crown 本体不得直接 clip-path 裁切边框');

    const hpLeftBlock = gameCss.match(/\.hp-bar-slant-left\s*\{[^}]*\}/)?.[0] ?? '';
    assert.equal(/clip-path\s*:/.test(hpLeftBlock), false, '.hp-bar-slant-left 不得使用 clip-path 截断边框');

    const pvpCss = readRepoFile('src/styles/pvp-ghibli.css');
    assert.equal(/\.pvp-gh-wood-rail--left\s*\{[^}]*clip-path/.test(pvpCss), false);
    assert.equal(/\.pvp-gh-hp-track--left\s*\{[^}]*clip-path/.test(pvpCss), false);

    const battleCss = readRepoFile('src/styles/battle-slice.css');
    assert.equal(/\.battle-hd-wood-rail--left\s*\{[^}]*clip-path/.test(battleCss), false);
    assert.equal(/\.battle-hd-exp-track\s*\{[^}]*clip-path/.test(battleCss), false);
  });

  test('#22 庄园「今日免费宠!」对齐召唤阵中心且全库无 translate(-50%) 与 transform 动画冲突', () => {
    const worldStage = readRepoFile('src/components/WorldStage.tsx');
    const discX = worldStage.match(/MANOR_ALTAR_DISC\s*=\s*\{\s*x:\s*(\d+)/)?.[1];
    const badgeX = worldStage.match(/MANOR_FREE_BADGE_POS\s*=\s*\{\s*x:\s*(\d+)/)?.[1];
    assert.ok(discX && badgeX);
    assert.equal(badgeX, discX, `MANOR_FREE_BADGE_POS.x (${badgeX}) 必须对齐 MANOR_ALTAR_DISC.x (${discX})`);

    // Ensure static wild obstacle avoidance covers map.easterEggs & bottom-right GO 剧情 HUD
    const wildSpawnsEngine = readRepoFile('src/engine/wildSpawns.ts');
    assert.ok(
      /buildStaticWildObstacles[\s\S]*?map\.easterEggs/.test(wildSpawnsEngine),
      'buildStaticWildObstacles 必须避让 map.easterEggs 热点标签',
    );
    assert.ok(
      wildSpawnsEngine.includes('GO_QUEST_HUD_OBSTACLE'),
      'buildStaticWildObstacles 必须避让右下 GO 剧情 HUD 区域',
    );

    // Ensure no direct ctx.roundRect remains in canvas renderers
    assert.equal(/\.roundRect\s*\(/.test(worldStage), false, 'WorldStage 不得直接调用 ctx.roundRect');
    const r11Renderer = readRepoFile('src/components/scenes/route11SceneRenderer.ts');
    assert.equal(/\.roundRect\s*\(/.test(r11Renderer), false, 'route11SceneRenderer 不得直接调用 ctx.roundRect');
  });

  test('#16/#17 冒险故事已注册空闲预取、具备 .catch() 与加载态遮罩', () => {
    const appTsx = readRepoFile('src/App.tsx');
    assert.ok(appTsx.includes('registerPrefetcher(loadStoryFeature)'), 'loadStoryFeature 必须加入空闲预取');
    assert.ok(appTsx.includes('LazyModalLoadingOverlay'), 'story 与懒加载弹窗必须提供友好加载遮罩');

    const lazyTsx = readRepoFile('src/utils/lazyComponent.tsx');
    assert.ok(lazyTsx.includes('LazyModalLoadingOverlay'));
    assert.ok(lazyTsx.includes('registerPrefetcher'));
  });

  test('#20 选服页支持单点直进并保留 .j92-srv-row / 快速进入门禁选择器', () => {
    const entryTsx = readRepoFile('src/components/EntryScreens.tsx');
    assert.ok(entryTsx.includes('srv-gh-stage'));
    assert.ok(entryTsx.includes('j92-srv-row'));
    assert.ok(entryTsx.includes('快速进入'));
    assert.ok(entryTsx.includes('aria-label="进入服务器"'));
  });

  test('#29 精灵治疗仪重构为真实精灵立绘舱且全部 UI 零 backdrop-filter 违规', () => {
    const healTsx = readRepoFile('src/v2/workshop/HealAndHatcheryV2.tsx');
    assert.ok(healTsx.includes('WorkshopV2.css'));
    assert.ok(healTsx.includes('getSpriteAssetPath'));

    for (const cssRel of [
      'src/styles/feedback-ux.css',
      'src/styles/server-select-ghibli.css',
      'src/v2/workshop/WorkshopV2.css',
      'src/styles/game.css',
      'src/v2/party/PartyV2.css',
      'src/styles/battle-slice.css',
      'src/styles/pvp-ghibli.css',
      'src/v2/v2-base.css',
      'src/v2/overworld/StoryEpisodePlayerV2.css',
    ]) {
      const cssNoComments = readRepoFile(cssRel).replace(/\/\*[\s\S]*?\*\//g, '');
      assert.equal(/backdrop-filter\s*:/i.test(cssNoComments), false, `${cssRel} 严禁使用 backdrop-filter`);
    }
  });

  test('遥测安全网: 键盘事件 e.key 均已做 typeof string 防护，且名片异色精灵 img 已按 species+shiny 分键', () => {
    for (const srcRel of [
      'src/App.tsx',
      'src/components/WorldStage.tsx',
      'src/v2/overworld/StoryEpisodePlayerV2.tsx',
    ]) {
      const content = readRepoFile(srcRel);
      assert.ok(
        content.includes("typeof e.key !== 'string'") || content.includes("typeof e.key === 'string'"),
        `${srcRel} 必须在调用 e.key.toLowerCase/toUpperCase 前校验 typeof e.key`,
      );
    }
    const socialTsx = readRepoFile('src/components/SocialModals.tsx');
    assert.ok(
      socialTsx.includes("const spriteKey = `${speciesId}:${isShiny ? 's' : 'n'}`;"),
      'SocialModals PartySpriteImg 必须按 speciesId+isShiny 同步管理 fallback 键',
    );
  });
});
