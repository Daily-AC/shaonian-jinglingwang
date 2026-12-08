#!/usr/bin/env node
/**
 * Deterministic compiler: research/spec/story_9chapters.json -> src/data/storyEpisodes.ts
 *
 * Usage:
 *   node scripts/compile-story-spec.mjs          # regenerate src/data/storyEpisodes.ts
 *   node scripts/compile-story-spec.mjs --check  # exit non-zero if generated output differs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SPEC_PATH = path.join(ROOT, 'research/spec/story_9chapters.json');
const OUT_PATH = path.join(ROOT, 'src/data/storyEpisodes.ts');
const CHECK_MODE = process.argv.includes('--check');

const VALID_NPC_KEYS = new Set([
  'xiaowu',
  'mo',
  'emily',
  'jiggs',
  'celia',
  'drzhang',
  'drj',
  'bill',
  'nicola',
  'mark',
  'sean',
  'allen',
  'jenny',
  'rock',
]);

const VALID_MAP_IDS = new Set([
  'home',
  'manor',
  'route11',
  'shanbei',
  'gym_victory',
  'lanxing',
  'qijie',
  'chunlei',
  'gym_forest',
  'route15',
  'eco_bamboo',
  'eco_ice',
  'battle_center',
  'gym_steel',
  'shenshou',
]);

const VALID_CONFIDENCES = new Set(['confirmed', 'partial', 'title_only']);
const VALID_ARCS = new Set(['光照会', '极英团', '传说']);

// Exact forbiddenMeta regex from scripts/test-engine.ts
const FORBIDDEN_META_RE =
  /重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014/;

// Additional player-copy hygiene regex (no Baike/dev/meta/adult/jargon leaks)
const EXTRA_COPY_HYGIENE_RE =
  /\[\d+\]|\[UNVERIFIED|存疑|百度百科|百科原文|考据|原版|待补全|待考|\bTODO\b|\bFIXME\b|\bv2\b|\bV2\b|\bspec\b|title_only|confidence|\bJSON\b|单机|零氪|实机|复刻|乐视云|Flash|video_|\.png|\.html|v\/9\/|重号|未录|过渡回|立绘|明雷|\bPvP\b|\bEV\b|\bIV\b|\b4P\b|\b5P\b|保底|彩蛋|死亡|害死|云端存档|本地缓存|未挂载|回调|视口|档案室|实录|抢救|视频索引|讨论贴|更新上线|西莉亚|滝|\bBOSS\b|\bBoss\b|行动值|喂食|开发者|血腥|文化总局/;

// Reject native OS UI emoji (keep normal CJK punctuation and standard symbols)
const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}]/u;

// Clean chapter metadata (kid-friendly, zero slash clutter where avoidable)
const CHAPTER_META = {
  0: {
    code: '序幕',
    title: '出发与胜利道馆',
    subtitle: '满十岁的清晨，和小武一起踏上趣丸岛的精灵冒险！',
    arc: '光照会',
  },
  1: {
    code: '第1章',
    title: '道馆巡礼与对战启蒙',
    subtitle: '游历蓝星镇、七节镇、春雷市与赛番市，结识各路馆主与教官。',
    arc: '光照会',
  },
  2: {
    code: '第2章',
    title: '北东远行与神秘来客',
    subtitle: '跨越冰原与古镇，迎来第二只主宠、初遇夏鲁鲁，暗影悄然逼近。',
    arc: '光照会',
  },
  3: {
    code: '第3章',
    title: '极英团反攻序幕',
    subtitle: '主张心灵契约的极英团现身龙东、飞雪与沈阳，道馆攻防打响！',
    arc: '极英团',
  },
  4: {
    code: '第4章',
    title: '三城道馆攻防战',
    subtitle: '圆度市、空志镇与白金港风波迭起，超进化之力初露锋芒。',
    arc: '极英团',
  },
  5: {
    code: '第5章',
    title: '超进化风暴与梦魇',
    subtitle: '狒狒王失控引发大讨论，师徒对决与传说精灵梦魇接连降临。',
    arc: '光照会',
  },
  6: {
    code: '第6章',
    title: '钢铁与云端的考验',
    subtitle: '忍者阿痕与阿南相继登场，奈奈花与侠客燕迎来华丽蜕变。',
    arc: '极英团',
  },
  7: {
    code: '第7章',
    title: '七节变故与神兽之争',
    subtitle: '欧若拉现身大地道馆，两大阵营围绕神兽山展开激烈交锋。',
    arc: '光照会',
  },
  8: {
    code: '第8章',
    title: '六代目与军师尼古拉',
    subtitle: '神秘老人六代目登场，军师尼古拉造访蓝星镇抛出信念之问。',
    arc: '极英团',
  },
  9: {
    code: '第9章',
    title: '扇贝镇终战序曲',
    subtitle: '师徒与挚友的羁绊经受考验，最终决战的钟声在扇贝镇敲响。',
    arc: '极英团',
  },
};

const BADGE_ID_BY_NAME = {
  胜利勋章: 'badge_victory',
  烈焰勋章: 'badge_flame',
  大地勋章: 'badge_earth',
  森林勋章: 'badge_forest',
  钢烈勋章: 'badge_steel',
  天雷勋章: 'badge_thunder',
  海浪勋章: 'badge_wave',
  飓风勋章: 'badge_hurricane',
  斗士勋章: 'badge_fighter',
  虫群勋章: 'badge_bug',
  冰雪勋章: 'badge_ice',
  毒雾勋章: 'badge_poison',
  异能勋章: 'badge_elite_psychic',
  怒炎勋章: 'badge_elite_flame',
  飞鹰勋章: 'badge_elite_flying',
  丛林勋章: 'badge_elite_jungle',
  冰霜勋章: 'badge_elite_frost',
  波浪勋章: 'badge_elite_wave',
  怒雷勋章: 'badge_elite_thunder',
  金钢勋章: 'badge_elite_steel',
  邪恶勋章: 'badge_elite_dark',
  鬼怪勋章: 'badge_elite_ghost',
  地怪勋章: 'badge_elite_earth',
  龙怪勋章: 'badge_elite_dragon',
};

const NPC_NAME_TO_KEY = {
  小武: 'xiaowu',
  莫老师: 'mo',
  艾米丽: 'emily',
  吉格斯: 'jiggs',
  希莉娅: 'celia',
  张博士: 'drzhang',
  J博士: 'drj',
  'J 博士': 'drj',
  比尔: 'bill',
  尼古拉: 'nicola',
  马克: 'mark',
  西恩: 'sean',
  阿伦: 'allen',
  珍妮: 'jenny',
  罗克: 'rock',
};

function cleanNpcName(name) {
  if (name === '凯（阿凯）') return '阿凯';
  if (name === '痕（阿痕）') return '阿痕';
  if (name === 'J博士') return 'J 博士';
  if (name === '光照会初代馆主' || name === '光照会馆主') return '光照会馆主们';
  return name.trim();
}

function cleanLocation(loc) {
  const s = loc.trim();
  if (s === '神兽领域 / 神兽山') return '神兽山';
  if (s === '生态区二（冰雪洞穴）') return '冰雪洞穴';
  if (s === '我的小屋') return '源深镇小屋';
  if (s === '11号公路') return '11 号公路';
  if (s === '19号公路') return '19 号公路';
  if (s === '20号公路') return '20 号公路';
  return s;
}

function inferMapId(locations) {
  const joined = locations.join(' ');
  if (joined.includes('胜利道馆')) return 'gym_victory';
  if (joined.includes('森林道馆')) return 'gym_forest';
  if (joined.includes('钢烈道馆') || joined.includes('赛番市')) return 'gym_steel';
  if (joined.includes('11号公路') || joined.includes('11 号公路')) return 'route11';
  if (joined.includes('源深镇') || joined.includes('小屋')) return 'home';
  if (joined.includes('扇贝镇')) return 'shanbei';
  if (joined.includes('蓝星镇') || joined.includes('烈焰道馆')) return 'lanxing';
  if (joined.includes('七节镇') || joined.includes('大地道馆')) return 'qijie';
  if (joined.includes('春雷市')) return 'chunlei';
  if (joined.includes('对战中心') || joined.includes('竞技中心') || joined.includes('闯关中心')) return 'battle_center';
  if (joined.includes('神兽山') || joined.includes('神兽领域')) return 'shenshou';
  if (joined.includes('冰雪洞穴') || joined.includes('生态区二') || joined.includes('飞雪市') || joined.includes('圆度市')) return 'eco_ice';
  if (joined.includes('绿竹林') || joined.includes('生态区一') || joined.includes('沉阳市')) return 'eco_bamboo';
  if (joined.includes('15号公路') || joined.includes('温泉') || joined.includes('白金港')) return 'route15';
  if (joined.includes('空志镇') || joined.includes('西映市') || joined.includes('龙东市')) return 'chunlei';
  return undefined;
}

function line(speaker, text, opts = {}) {
  const out = { speaker, text };
  if (opts.title) out.speakerTitle = opts.title;
  if (opts.npcKey) out.npcKey = opts.npcKey;
  if (opts.mood) out.mood = opts.mood;
  if (opts.choices) out.choices = opts.choices;
  return out;
}

const narrator = (text, mood) => line('旁白', text, { npcKey: 'narrator', mood });
const hero = (text, mood) => line('你', text, { title: '见习训练师', npcKey: 'player', mood });

// Full playable scripts for Chapters 0–3 (seq 1..32, all 32 episodes)
const FULL_SCRIPTS_BY_SEQ = {
  1: {
    summary: '年满 10 岁的清晨，邻居好友小武敲响源深镇小屋的门，邀你领回第一只伙伴精灵，踏上 11 号公路开启训练师之旅。',
    locations: ['源深镇', '源深镇小屋', '11 号公路'],
    keyNpcs: ['小武'],
    unlocks: ['初始主宠伙伴', '11 号公路野外捕捉'],
    legacyQuestId: 'q1_depart',
    mapId: 'home',
    dialogue: [
      narrator('人们和精灵相亲相爱，共同生活在这个世界。从有历史记载以来，人类就与精灵彼此陪伴。'),
      narrator('50 年前，人类以一种特殊的果子为原型发明了精灵球，精灵的时代正式拉开帷幕！无数少年背起行囊，以成为伟大的精灵训练师为最高荣耀。'),
      narrator('每年满 10 岁的少年都会独自踏上旅程，而你今年也正好 10 岁。清晨的阳光洒进源深镇小屋，门外传来了熟悉的敲门声……'),
      line('小武', '喂——太阳都晒到窗台啦！快醒醒，今天可是我们满 10 岁的大日子！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
      }),
      line('小武', '火芯兔、波波熊、幼芽鹿——不管选了哪一位，它都是会一直陪在你身边的命定伙伴哦！记住啦，初始主宠可不能放回仓库！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'happy',
        choices: [
          {
            id: 'c_depart_king',
            label: '我要成为最厉害的精灵王！',
            sublabel: '热血誓言',
            flag: 'depart_oath',
            value: 'king',
            replyLines: [
              line('小武', '哈哈，有骨气！不过精灵王的宝座我可不会轻易让给你，咱们赛场上见真章！', {
                title: '邻居劲敌',
                npcKey: 'xiaowu',
                mood: 'excited',
              }),
            ],
          },
          {
            id: 'c_depart_friend',
            label: '想和精灵伙伴一起看遍趣丸岛！',
            sublabel: '羁绊誓言',
            flag: 'depart_oath',
            value: 'friend',
            replyLines: [
              line('小武', '说得真好！听说从源深镇往北走，每个城镇的风景和精灵都完全不一样呢！', {
                title: '邻居劲敌',
                npcKey: 'xiaowu',
                mood: 'happy',
              }),
            ],
          },
        ],
      }),
      hero('精灵球准备好了，出发去 11 号公路吧！', 'excited'),
      line('小武', '太棒啦！到了 11 号公路，记得先把野生精灵的体力压低再丢精灵球，收服新伙伴后我们在北边的扇贝镇会合！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 2000,
      stamps: 2,
      expAll: 260,
      title: '初来乍到',
      items: [
        { itemId: 'ball_normal', count: 5 },
        { itemId: 'potion_small', count: 3 },
      ],
      notes: ['解锁 11 号公路冒险指引'],
    },
  },

  2: {
    summary: '穿过 11 号公路抵达训练师协会发源地扇贝镇，走进胜利道馆挑战对战宗师莫老师，争夺人生第一枚道馆勋章。',
    locations: ['扇贝镇', '胜利道馆'],
    keyNpcs: ['莫老师', '小武'],
    unlocks: ['道馆挑战之路', '扇贝镇广场'],
    legacyQuestId: 'q2_victory_gym',
    mapId: 'gym_victory',
    dialogue: [
      narrator('沿着微风轻拂的 11 号公路一路向北，热闹的扇贝镇出现在眼前。这里是训练师协会的发源地，街角停着全镇唯一一辆粉红小轿车。'),
      line('小武', '看啊，前面就是胜利道馆！馆主莫老师可是大名鼎鼎的对战宗师，我刚才在门口观察了好久！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
      }),
      narrator('推开厚重的木门，温暖的阳光穿过道馆天窗洒在擂台中央。莫老师负手而立，目光温和却充满威严。'),
      line('莫老师', '欢迎来到扇贝镇胜利道馆，来自源深镇的新人。你身边的伙伴眼神清澈，看来你们相处得很不错。', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'normal',
      }),
      line('莫老师', '道馆正式考核不能使用背包道具，也不能中途逃跑——这是训练师与伙伴之间堂堂正正的约定。', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'serious',
      }),
      line('莫老师', '很好！让我看看你的实力如何吧！', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep02_mo',
      kind: 'gym',
      label: '胜利道馆考核战',
      opponentName: '莫老师',
      npcKey: 'mo',
      gymId: 'gym_victory',
      mapId: 'gym_victory',
      team: [
        { speciesId: 'xiaoshun', level: 8 },
        { speciesId: 'feifeitouling', level: 10 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 10,
    },
    postBattleDialogue: [
      line('莫老师', '精彩！你的指挥果断而冷静，狒狒头领也被你的气势折服了。', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'happy',
      }),
      line('莫老师', '这枚「胜利勋章」属于你了！从今天起，你就是一名真正的趣丸岛挑战者。下一站去东南方的蓝星镇找艾米丽吧！', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'happy',
      }),
      line('小武', '哇！真的赢下莫老师啦！我也得加紧特训，绝不能被你甩开太远！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
      }),
    ],
    reward: {
      pearls: 3500,
      stamps: 3,
      expAll: 650,
      badgeId: 'badge_victory',
      badgeName: '胜利勋章',
      title: '超新星',
      items: [
        { itemId: 'ball_great', count: 5 },
        { itemId: 'donut_small', count: 4 },
      ],
    },
  },

  3: {
    summary: '来到充满嘉年华彩旗的蓝星镇，挑战马戏团团长兼烈焰道馆馆主艾米丽，在跃动的火圈舞台上争夺烈焰勋章。',
    locations: ['蓝星镇', '烈焰道馆'],
    keyNpcs: ['艾米丽'],
    unlocks: ['蓝星镇烈焰道馆'],
    legacyQuestId: 'q3_flame_earth',
    mapId: 'lanxing',
    dialogue: [
      narrator('五彩帐篷与气球点缀着蓝星镇广场，空气里飘着甜丝丝的爆米花和拉面香气。广场尽头的烈焰道馆里，火圈正呼呼旋转！'),
      line('艾米丽', '呼——刚排练完三场高空杂技，肚子饿得咕咕叫，我可是连任蓝星镇吃拉面大赛的冠军呢！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'normal',
      }),
      hero('艾米丽馆主你好！我刚拿到了莫老师的胜利勋章，特来挑战烈焰道馆！', 'excited'),
      line('艾米丽', '哎呀，扇贝镇的新人？正准备去吃大碗叉烧拉面呢……好麻烦哦，你到底行不行啊！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'serious',
      }),
      line('艾米丽', '既然来了就别浪费时间啦！卷卷猫，别把刚烫好的卷毛弄乱，三分钟结束战斗去吃面！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep03_emily',
      kind: 'gym',
      label: '烈焰道馆考核战',
      opponentName: '艾米丽',
      npcKey: 'emily',
      gymId: 'gym_flame',
      mapId: 'lanxing',
      team: [
        { speciesId: 'nuanyingwu', level: 13 },
        { speciesId: 'juanjuanmao', level: 15 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 15,
    },
    postBattleDialogue: [
      line('艾米丽', '哇啊，真的输给你啦！你的火焰应对节奏超厉害，连卷卷猫都累得吐舌头了！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'shock',
      }),
      line('艾米丽', '拿好这枚热腾腾的「烈焰勋章」！对了，去七节镇见吉格斯时千万别提咖啡，那家伙是个超级茶道控哦！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 5500,
      stamps: 4,
      expAll: 1400,
      badgeId: 'badge_flame',
      badgeName: '烈焰勋章',
      items: [
        { itemId: 'donut_mid', count: 3 },
        { itemId: 'ball_great', count: 5 },
      ],
    },
  },

  4: {
    summary: '走进群山环抱的七节镇，结识三届摄影冠军兼茶道爱好者吉格斯，在岩壁回响的大地道馆迎接地面系考验。',
    locations: ['七节镇', '大地道馆'],
    keyNpcs: ['吉格斯'],
    unlocks: ['七节镇大地道馆'],
    mapId: 'qijie',
    dialogue: [
      narrator('穿过蜿蜒的山道，宁静的七节镇坐落在七座青翠山峰之间。还未走进大地道馆，一阵清幽的茶香先迎面扑来。'),
      line('吉格斯', '咔嚓！——嗯，光影角度刚刚好。年轻的训练师，你和伙伴并肩前行的神情非常有故事感。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'happy',
      }),
      line('吉格斯', '先坐下喝杯清茶吧。放心，我这里绝不碰苦涩的咖啡。旅行拍照与精灵对战一样，贵在心境沉稳。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'normal',
      }),
      line('吉格斯', '听说艾米丽那丫头把烈焰勋章交给你了？不过地面系可不怕电系招式，电系打地面系可是无效的哦！', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'serious',
      }),
      line('吉格斯', '很好！让我看看你的实力如何吧！坚甲兽，站稳大地！', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep04_jiggs',
      kind: 'gym',
      label: '大地道馆考核战',
      opponentName: '吉格斯',
      npcKey: 'jiggs',
      gymId: 'gym_earth',
      mapId: 'qijie',
      team: [
        { speciesId: 'zuandishu', level: 19 },
        { speciesId: 'tifeng', level: 20 },
        { speciesId: 'jianjiashou', level: 22 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 22,
    },
    postBattleDialogue: [
      line('吉格斯', '精彩绝伦的构图与反击！刚才那记致胜一击，我的相机已经替你定格下来了。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'happy',
      }),
      line('吉格斯', '收下「大地勋章」吧。若以后在沈阳见到阿彻，帮我看看那孩子有没有好好照顾自己的虫系伙伴。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'normal',
      }),
    ],
    reward: {
      pearls: 8000,
      stamps: 5,
      expAll: 2200,
      badgeId: 'badge_earth',
      badgeName: '大地勋章',
      items: [
        { itemId: 'donut_mid', count: 4 },
        { itemId: 'iv_stone', count: 2 },
      ],
    },
  },

  5: {
    summary: '前往春雷市的山间驿道上，热心的旅行向导妮欧娜为你指路，并分享精灵回复与属性搭配的实用心得。',
    locations: ['七节镇近郊', '春雷市山道'],
    keyNpcs: ['妮欧娜'],
    unlocks: ['春雷市云端路径'],
    mapId: 'qijie',
    dialogue: [
      narrator('离开七节镇没走多远，山间起了一层薄雾。路边石亭下，一位背着大号旅行包的姐姐正朝你热情招手。'),
      line('妮欧娜', '嗨！小训练师，看你胸前闪亮的勋章，是准备去春雷市挑战森林道馆吧？我是常在山道巡游的妮欧娜！', {
        title: '热心向导',
        mood: 'happy',
      }),
      line('妮欧娜', '云端莲花舞台上的希莉娅小姐擅长草系精灵，出发前记得把伙伴们的体力都回复满哦！你想先听哪条小贴士呀？', {
        title: '热心向导',
        mood: 'normal',
        choices: [
          {
            id: 'c_niona_type',
            label: '想了解草系道馆的克制技巧',
            sublabel: '对战心得',
            flag: 'niona_tip',
            value: 'type',
            replyLines: [
              line('妮欧娜', '草系精灵最怕火、冰、飞、毒、虫系招式，而且它们免疫寄生种子！带上擅长火系或飞行系的伙伴会轻松很多哦。', {
                title: '热心向导',
                mood: 'happy',
              }),
            ],
          },
          {
            id: 'c_niona_care',
            label: '想了解怎么让精灵更快成长',
            sublabel: '培育心得',
            flag: 'niona_tip',
            value: 'care',
            replyLines: [
              line('妮欧娜', '除了野外切磋和甜甜圈，以后还可以去对战中心找各位教官特训，或者去 15 号公路泡温泉放松升级！', {
                title: '热心向导',
                mood: 'excited',
              }),
            ],
          },
        ],
      }),
      hero('谢谢妮欧娜姐姐！这些建议太实用了！', 'happy'),
      line('妮欧娜', '不客气！这几瓶体力回复药和精灵球送给你当路费，顺着彩虹石阶一直往上就能看到春雷市啦，加油！', {
        title: '热心向导',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 2600,
      stamps: 2,
      expAll: 900,
      items: [
        { itemId: 'potion_mid', count: 3 },
        { itemId: 'ball_great', count: 3 },
      ],
    },
  },

  6: {
    summary: '登上春雷市云海之上的悬浮石莲花舞台，在漫天彩灯与掌声中挑战百变歌坛小天后希莉娅，赢取森林勋章。',
    locations: ['春雷市', '森林道馆'],
    keyNpcs: ['希莉娅'],
    unlocks: ['春雷市森林道馆'],
    legacyQuestId: 'q5_forest_gym',
    mapId: 'gym_forest',
    dialogue: [
      narrator('踏上浮在云海间的巨型石莲花，轻快的旋律随花瓣飘荡。无数粉丝正挥舞荧光棒等待舞台中央的那道身影！'),
      line('希莉娅', '欢迎登上春雷市云端莲花舞台！今天灯光这么柔和，应该看不出我昨晚练歌的小小黑眼圈吧……咳咳！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'happy',
      }),
      line('希莉娅', '艾米丽刚才发来消息说，有个超厉害的新人赢走了她的烈焰勋章，看来就是你啦！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'normal',
      }),
      hero('希莉娅姐姐的舞台好耀眼！请和我来一场全力以赴的对战吧！', 'excited'),
      line('希莉娅', '说得好！无论是唱歌还是精灵对战，我都会全力以赴！奈奈花，奏响森林的旋律吧！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep06_celia',
      kind: 'gym',
      label: '森林道馆考核战',
      opponentName: '希莉娅',
      npcKey: 'celia',
      gymId: 'gym_forest',
      mapId: 'gym_forest',
      team: [
        { speciesId: 'mianmianqiu', level: 26 },
        { speciesId: 'nenyelu', level: 27 },
        { speciesId: 'nainaihua', level: 29 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 29,
    },
    postBattleDialogue: [
      line('希莉娅', '哗——听见观众席的掌声了吗？大家都在为你的精彩表现欢呼呢！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'happy',
      }),
      line('希莉娅', '这枚散发青草香气的「森林勋章」送给你！接下来记得去对战中心逛逛，西恩教官的趣味特训超好玩哦！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 11000,
      stamps: 6,
      expAll: 4200,
      badgeId: 'badge_forest',
      badgeName: '森林勋章',
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'nature_tonic', count: 1 },
      ],
    },
  },

  7: {
    summary: '走进热闹的对战中心，在大乱斗教官西恩的带领下体验随机交换精灵的「精灵大乱斗」，锻炼临场应变能力。',
    locations: ['对战中心'],
    keyNpcs: ['西恩'],
    unlocks: ['精灵大乱斗'],
    mapId: 'battle_center',
    dialogue: [
      narrator('刚踏进对战中心大厅，欢呼声与电子记分牌的叮当声扑面而来。一位戴着护目镜的爽朗教官大步走来。'),
      line('西恩', '嘿！新晋四徽章挑战者！我是大乱斗教官西恩。想不想试试全岛最考验眼力与运气的「精灵大乱斗」？', {
        title: '大乱斗教官',
        npcKey: 'sean',
        mood: 'excited',
      }),
      line('西恩', '规则超简单：双方各派出 3 只精灵随机打乱交换，完全不消耗行动力！就算平时没练过的属性，也能借机熟悉招式！', {
        title: '大乱斗教官',
        npcKey: 'sean',
        mood: 'normal',
      }),
      hero('随机交换精灵？听起来好刺激，请西恩教官指教！', 'excited'),
      line('西恩', '哈哈，先和我来一局热身示范赛，赢了就能赚努力值和声望奖励！准备接招！', {
        title: '大乱斗教官',
        npcKey: 'sean',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep07_sean',
      kind: 'rival',
      label: '大乱斗热身赛',
      opponentName: '西恩教官',
      npcKey: 'sean',
      mapId: 'battle_center',
      team: [
        { speciesId: 'bobo', level: 26 },
        { speciesId: 'mianmianqiu', level: 27 },
        { speciesId: 'nuanyingwu', level: 28 },
      ],
      recommendedLevel: 28,
    },
    postBattleDialogue: [
      line('西恩', '打得漂亮！不管拿到哪只精灵都能迅速看清属性克制，你天生就是大乱斗的好手！', {
        title: '大乱斗教官',
        npcKey: 'sean',
        mood: 'happy',
      }),
      line('西恩', '以后随时来对战中心找我开一局！听说赛番市的 J 博士最近正在研究神奇的晶核，快去瞧瞧吧！', {
        title: '大乱斗教官',
        npcKey: 'sean',
        mood: 'normal',
      }),
    ],
    reward: {
      pearls: 3600,
      stamps: 3,
      expAll: 1800,
      items: [{ itemId: 'ev_fruit', count: 3 }],
      notes: ['对战中心可随时参加精灵大乱斗'],
    },
  },

  8: {
    summary: '前往科技之城赛番市，挑战热爱发明的科学狂人 J 博士，感受钢铁与磁场的威力，赢取钢烈勋章与超进化晶核。',
    locations: ['赛番市', '钢烈道馆'],
    keyNpcs: ['J 博士', '张博士'],
    unlocks: ['赛番市钢烈道馆', '超进化研究'],
    legacyQuestId: 'q6_mega_steel',
    mapId: 'gym_steel',
    dialogue: [
      narrator('赛番市高楼间闪烁着蓝白色电流，钢烈道馆内部就像一座齿轮与磁环交错的巨大实验室。'),
      line('张博士', '小训练师，你来得正好！J 博士正在做关键实验，我们刚刚讨论了精灵突破潜能的「超进化」课题。', {
        title: '精灵研究员',
        npcKey: 'drzhang',
        mood: 'normal',
      }),
      line('J 博士', '咕噜咕噜……奇怪，我的怀表在水壶里煮了十分钟怎么还是硬的？这是为什么呢？……啊！原来忘了拿鸡蛋！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'shock',
      }),
      line('J 博士', '咳咳！有挑战者光临！和平需要我来支持，正义的使者就是我！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'excited',
      }),
      line('J 博士', '钢系精灵意志如铁，还免疫中毒状态！让我用磁场与钢铁检验你是否配得上驾驭超进化的光芒吧！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'serious',
      }),
    ],
    battleHook: {
      id: 'story_ep08_drj',
      kind: 'gym',
      label: '钢烈道馆考核战',
      opponentName: 'J 博士',
      npcKey: 'drj',
      gymId: 'gym_steel',
      mapId: 'gym_steel',
      team: [
        { speciesId: 'xiaofatiao_alt', level: 35 },
        { speciesId: 'jiqiaomoling', level: 36 },
        { speciesId: 'cilijuxie', level: 38 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 38,
    },
    postBattleDialogue: [
      line('J 博士', '滴滴滴——仪器爆表了！这是为什么呢？原来是你和精灵之间温暖的信任打破了我的钢铁防线！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'excited',
      }),
      line('J 博士', '收下「钢烈勋章」和这枚「超进化晶核」吧！记住，真正唤醒力量的不是冰冷的数据，而是尊重伙伴的心意！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 15000,
      stamps: 8,
      expAll: 7500,
      badgeId: 'badge_steel',
      badgeName: '钢烈勋章',
      items: [
        { itemId: 'mega_core', count: 1 },
        { itemId: 'quality_capsule', count: 1 },
      ],
    },
  },

  9: {
    summary: '莫老师的高徒珍妮在对战中心施展全息镜像术，引导你直面青蓝色幻象伙伴，开启高经验特训「幻象大作战」。',
    locations: ['对战中心'],
    keyNpcs: ['珍妮'],
    unlocks: ['幻象大作战'],
    mapId: 'battle_center',
    dialogue: [
      narrator('对战中心的银色投影室微微亮起，莫老师的得意弟子珍妮站在光阵中央，轻轻挥手便浮现出青蓝色的光影。'),
      line('珍妮', '你好呀！莫老师常夸你进步神速。我是幻象教官珍妮，今天想请你挑战一个最特别、也最难缠的对手——你自己！', {
        title: '幻象教官',
        npcKey: 'jenny',
        mood: 'happy',
      }),
      hero('挑战我自己？怎么做到呀？', 'shock'),
      line('珍妮', '这套全息光阵可以映照出三只强力伙伴的青蓝幻象。战胜镜中的强敌，能帮队伍迅速积累丰厚经验哦！', {
        title: '幻象教官',
        npcKey: 'jenny',
        mood: 'normal',
      }),
      line('珍妮', '光阵启动！看清自己的招式破绽，漂亮地超越过去吧！', {
        title: '幻象教官',
        npcKey: 'jenny',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep09_jenny',
      kind: 'rival',
      label: '全息幻象试炼',
      opponentName: '珍妮的镜像幻象',
      npcKey: 'jenny',
      mapId: 'battle_center',
      team: [
        { speciesId: 'huoweitu', level: 34 },
        { speciesId: 'bonaxiong', level: 34 },
        { speciesId: 'nenyelu', level: 35 },
      ],
      recommendedLevel: 36,
    },
    postBattleDialogue: [
      line('珍妮', '好俐落的反击！连最熟悉自己的镜像都跟不上你的节奏了！', {
        title: '幻象教官',
        npcKey: 'jenny',
        mood: 'happy',
      }),
      line('珍妮', '每天记得来找我打幻象大作战哦，西映市的天雷道馆可比想象中更火热呢！', {
        title: '幻象教官',
        npcKey: 'jenny',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 4200,
      stamps: 3,
      expAll: 4600,
      items: [{ itemId: 'donut_mid', count: 3 }],
      notes: ['对战中心已开放每日幻象大作战'],
    },
  },

  10: {
    summary: '踏入霓虹闪耀的摇滚都市西映市，挑战雷兽乐队主唱兼天雷道馆馆主翎，在电吉他轰鸣中争夺天雷勋章。',
    locations: ['西映市', '天雷道馆'],
    keyNpcs: ['翎'],
    unlocks: ['西映市天雷道馆'],
    mapId: 'chunlei',
    dialogue: [
      narrator('西映市的街头挂满音符灯牌，一阵震撼人心的电吉他音浪从天雷道馆传出。雷兽乐队主唱翎正倚在音箱旁调弦。'),
      line('翎', '慢着，先别鼓掌……嗯？又来一个想找我签名的挑战者？完全没必要。', {
        title: '天雷道馆馆主 · 雷兽主唱',
        mood: 'normal',
      }),
      hero('我不是来要签名的，我是来挑战天雷道馆、赢取天雷勋章的！', 'serious'),
      line('翎', '哦？眼神挺带电嘛！听好了——我是将会成为摇滚之王的男人！', {
        title: '天雷道馆馆主 · 雷兽主唱',
        mood: 'excited',
      }),
      line('翎', '少说废话，完全没必要客气！闪电猎犬，把音量推到最大，用雷鸣震撼全场吧！', {
        title: '天雷道馆馆主 · 雷兽主唱',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep10_ling',
      kind: 'gym',
      label: '天雷道馆考核战',
      opponentName: '翎',
      mapId: 'chunlei',
      team: [
        { speciesId: 'pipinuo', level: 37 },
        { speciesId: 'dianmiemie', level: 39 },
        { speciesId: 'shandianliequan', level: 41 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 40,
    },
    postBattleDialogue: [
      line('翎', '……呼，这一场对决的节奏简直像最燃的安可曲！看来刚才说的话得收回一半。', {
        title: '天雷道馆馆主 · 雷兽主唱',
        mood: 'happy',
      }),
      line('翎', '接着！「天雷勋章」归你了。带着这股电光火石的劲头继续向前冲吧，摇滚可不会停在原地！', {
        title: '天雷道馆馆主 · 雷兽主唱',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 12000,
      stamps: 6,
      expAll: 5600,
      badgeId: 'badge_thunder',
      badgeName: '天雷勋章',
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'pp_elixir', count: 2 },
      ],
    },
  },

  11: {
    summary: '在对战中心结识赛马教官马克，学习「田忌赛马」三局两胜的巧妙排阵之道，以弱胜强赢取邮票与甜甜圈。',
    locations: ['对战中心'],
    keyNpcs: ['马克'],
    unlocks: ['田忌赛马'],
    mapId: 'battle_center',
    dialogue: [
      narrator('对战中心的环形擂台周围站着六名严阵以待的学员，赛马教官马克手持战术板，正笑眯眯地看着你。'),
      line('马克', '哈喽！听说你一路赢下了六枚勋章，不过光靠硬碰硬可走不到顶点哦！我是教官马克。', {
        title: '赛马教官',
        npcKey: 'mark',
        mood: 'happy',
      }),
      line('马克', '听过「田忌赛马」的故事吗？用巧劲避开对手最强的一棒，把王牌留给关键局，就能以智取胜！', {
        title: '赛马教官',
        npcKey: 'mark',
        mood: 'normal',
      }),
      line('马克', '在这里挑战六位学员和我，全队经验均分而且不消耗行动力。来吧，先用三对三排阵检验你的谋略！', {
        title: '赛马教官',
        npcKey: 'mark',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep11_mark',
      kind: 'rival',
      label: '田忌赛马终关战',
      opponentName: '马克教官',
      npcKey: 'mark',
      mapId: 'battle_center',
      team: [
        { speciesId: 'shunmaoquan', level: 38 },
        { speciesId: 'haodouxiong', level: 40 },
        { speciesId: 'xiongmaodaxia', level: 42 },
      ],
      recommendedLevel: 41,
    },
    postBattleDialogue: [
      line('马克', '妙啊！出场顺序拿捏得恰到好处，把我的阵型完全打乱了！', {
        title: '赛马教官',
        npcKey: 'mark',
        mood: 'happy',
      }),
      line('马克', '这 4 张邮票和甜甜圈拿好！往西走就是海岸明珠白金港，珊瑚船长的脾气可比海浪还火爆，小心应对哦！', {
        title: '赛马教官',
        npcKey: 'mark',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 5000,
      stamps: 4,
      expAll: 4200,
      items: [
        { itemId: 'donut_mid', count: 2 },
        { itemId: 'donut_small', count: 3 },
      ],
      notes: ['对战中心可反复挑战田忌赛马'],
    },
  },

  12: {
    summary: '抵达最西端海岸白金港，在涛声与海鸥鸣叫中挑战光照会四强之一的铁血船长珊瑚，争夺海浪勋章。',
    locations: ['白金港', '海浪道馆'],
    keyNpcs: ['珊瑚'],
    unlocks: ['白金港海浪道馆'],
    mapId: 'route15',
    dialogue: [
      narrator('湛蓝的大海铺展到天际，巨型帆船停泊在白金港码头。甲板改建而成的海浪道馆上，海风猎猎作响。'),
      line('珊瑚', '哈哈哈！哪个小家伙敢踏上老夫的甲板？白金港的海浪可从不照顾胆小鬼！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'excited',
      }),
      hero('珊瑚船长您好！我走过六座道馆来到这里，请接受我的挑战！', 'serious'),
      line('珊瑚', '莫老师和那帮小年轻都夸过的苗子？哼，光听传闻老夫可不认账——你有本事就打赢我试试啊！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'excited',
      }),
      line('珊瑚', '扬帆起锚！让水炮和浪花把这场第 1 章的压轴之战推向高潮吧！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'serious',
      }),
    ],
    battleHook: {
      id: 'story_ep12_shanhu',
      kind: 'gym',
      label: '海浪道馆考核战',
      opponentName: '珊瑚船长',
      mapId: 'route15',
      team: [
        { speciesId: 'cihaidan', level: 41 },
        { speciesId: 'kuangyaoyu', level: 43 },
        { speciesId: 'lianpaoyu', level: 45 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 44,
    },
    postBattleDialogue: [
      line('珊瑚', '痛快！真痛快！老夫好久没见过像你这样迎着巨浪还敢正面突进的少年了！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'happy',
      }),
      line('珊瑚', '这枚「海浪勋章」你当之无愧！顺便回对战中心看看我的徒弟阿伦，他最近在守着那座神奇的梦幻之塔呢！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 14000,
      stamps: 7,
      expAll: 6800,
      badgeId: 'badge_wave',
      badgeName: '海浪勋章',
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'donut_large', count: 1 },
      ],
    },
  },

  13: {
    summary: '受珊瑚船长推荐，在对战中心拜访龙系教官阿伦，开启七层轮盘攀登玩法「梦幻之塔」，迎战龙系守关精灵。',
    locations: ['对战中心'],
    keyNpcs: ['阿伦'],
    unlocks: ['梦幻之塔'],
    mapId: 'battle_center',
    dialogue: [
      narrator('第 2 章的旅程拉开序幕！在对战中心高耸的拱门前，一座闪烁金红光芒的七层轮盘高塔静静矗立。'),
      line('阿伦', '啊，你就是打赢珊瑚师父的那位训练师吧！我是梦幻之塔的守关教官阿伦。', {
        title: '闯塔教官',
        npcKey: 'allen',
        mood: 'happy',
      }),
      line('阿伦', '拉动红色拉杆，每层都有八格惊喜考验！只要一路闯关登顶，还能冲击双倍经验大奖哦！', {
        title: '闯塔教官',
        npcKey: 'allen',
        mood: 'normal',
      }),
      line('阿伦', '高塔深处住着强悍的龙系守关精灵。先和我的龙系伙伴过过招，证明你有资格踏上第一层吧！', {
        title: '闯塔教官',
        npcKey: 'allen',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep13_allen',
      kind: 'rival',
      label: '梦幻之塔入塔试炼',
      opponentName: '阿伦教官',
      npcKey: 'allen',
      mapId: 'battle_center',
      team: [
        { speciesId: 'youmolong', level: 43 },
        { speciesId: 'baoshilong', level: 45 },
      ],
      recommendedLevel: 45,
    },
    postBattleDialogue: [
      line('阿伦', '厉害！连宝石龙的龙威都挡不住你的攻势，师父果然没有看错人！', {
        title: '闯塔教官',
        npcKey: 'allen',
        mood: 'happy',
      }),
      line('阿伦', '梦幻之塔的大门已经为你敞开！接下来向北方的航空小镇空志镇出发，去见见那位 15 岁的天才飞行员吧！', {
        title: '闯塔教官',
        npcKey: 'allen',
        mood: 'normal',
      }),
    ],
    reward: {
      pearls: 6000,
      stamps: 4,
      expAll: 6200,
      items: [{ itemId: 'donut_large', count: 1 }],
      notes: ['解锁梦幻之塔七层闯关'],
    },
  },

  14: {
    summary: '飞往航空小镇空志镇，挑战 15 岁双料博士兼业余飞行员橙子，在呼啸气流中赢取飓风勋章。',
    locations: ['空志镇', '飓风道馆'],
    keyNpcs: ['橙子'],
    unlocks: ['空志镇飓风道馆'],
    mapId: 'chunlei',
    dialogue: [
      narrator('螺旋桨的嗡鸣声回荡在蓝天之上，空志镇的跑道旁停着一架明橙色的小飞机。一位戴着飞行帽的少女轻巧跃下机翼。'),
      line('橙子', '橙子、橙子、橙子、橙子，开飞机的橙子！——哇，请把你手里的精灵球先稍微收一下下，我最讨厌圆滚滚的东西了！', {
        title: '飓风道馆馆主 · 天才少女',
        mood: 'excited',
      }),
      hero('哈哈，抱歉抱歉！J 博士提到过你，说你是他的忘年交双料博士！', 'happy'),
      line('橙子', 'J 博士那老顽童又把怀表当鸡蛋煮了吧？不过谈到飞行系精灵与气流计算，我可一点都不输给他！', {
        title: '飓风道馆馆主 · 天才少女',
        mood: 'happy',
      }),
      line('橙子', '跑道清空，风速完美！接下飓风道馆的疾风考验吧！', {
        title: '飓风道馆馆主 · 天才少女',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep14_chengzi',
      kind: 'gym',
      label: '飓风道馆考核战',
      opponentName: '橙子',
      mapId: 'chunlei',
      team: [
        { speciesId: 'fukongyi', level: 44 },
        { speciesId: 'rubi', level: 46 },
        { speciesId: 'qiakesi', level: 48 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 47,
    },
    postBattleDialogue: [
      line('橙子', '呜哇——气流预测竟然全部被你躲开了！你和伙伴的默契比最精密的仪表还要神奇！', {
        title: '飓风道馆馆主 · 天才少女',
        mood: 'shock',
      }),
      line('橙子', '这枚「飓风勋章」送给你（还好它是菱形羽毛样式，不是圆的！）。下次记得帮我给 J 博士带个好呀！', {
        title: '飓风道馆馆主 · 天才少女',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 15000,
      stamps: 7,
      expAll: 7600,
      badgeId: 'badge_hurricane',
      badgeName: '飓风勋章',
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'iv_stone', count: 2 },
      ],
    },
  },

  15: {
    summary: '在对战中心中央擂台结识戴着红色拳套的教官罗克，来一场热血澎湃的切磋对决，打磨格斗与王者之战技巧。',
    locations: ['对战中心'],
    keyNpcs: ['罗克'],
    unlocks: ['切磋对战'],
    mapId: 'battle_center',
    dialogue: [
      narrator('回到对战中心补给时，中央聚光灯下的擂台传来阵阵拳风。戴着红拳击手套的教官罗克双拳一碰，朝你扬起下巴。'),
      line('罗克', '哟！八枚勋章在手，气势已经完全不一样了！我是教官罗克，专门负责切磋对战与王者之战！', {
        title: '王者之战教官',
        npcKey: 'rock',
        mood: 'excited',
      }),
      line('罗克', '想在接下来的北域道馆站稳脚跟，光靠属性克制还不够，还得学会预判对手的换阵与强化时机！', {
        title: '王者之战教官',
        npcKey: 'rock',
        mood: 'serious',
      }),
      line('罗克', '来吧！上擂台和我切磋一回合，用拳头与汗水赢得属于强者的荣誉值！', {
        title: '王者之战教官',
        npcKey: 'rock',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep15_rock',
      kind: 'rival',
      label: '中央擂台切磋战',
      opponentName: '罗克教官',
      npcKey: 'rock',
      mapId: 'battle_center',
      team: [
        { speciesId: 'lingke', level: 46 },
        { speciesId: 'mandouxiongmao', level: 48 },
      ],
      recommendedLevel: 48,
    },
    postBattleDialogue: [
      line('罗克', '漂亮！硬碰硬也丝毫不落下风，你的队伍真是越打越强了！', {
        title: '王者之战教官',
        npcKey: 'rock',
        mood: 'happy',
      }),
      line('罗克', '下一站圆度市的小震是个出了名的武痴，对了——千万别在他面前掉零食碎屑，他爱干净得很！', {
        title: '王者之战教官',
        npcKey: 'rock',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 6800,
      stamps: 4,
      expAll: 6800,
      items: [{ itemId: 'ev_fruit', count: 4 }],
      notes: ['解锁对战中心切磋试炼'],
    },
  },

  16: {
    summary: '踏入一尘不染的雪域工业港圆度市，挑战自律又爱干净的神拳小子小震，在斗士道馆赢取斗士勋章。',
    locations: ['圆度市', '斗士道馆'],
    keyNpcs: ['小震'],
    unlocks: ['圆度市斗士道馆'],
    mapId: 'eco_ice',
    dialogue: [
      narrator('圆度市的钢铁地板被擦得能照出人影，斗士道馆内连一粒灰尘都找不到。神拳小子小震正一丝不苟地整理道服。'),
      line('小震', '请先在门口踏垫蹭干净雪水再进场……嗯，很好，鞋底非常整洁！', {
        title: '斗士道馆馆主 · 神拳小子',
        mood: 'normal',
      }),
      line('小震', '作为一个学武之人，我必须时刻监督自己！每天挥拳一千次、清扫道馆三遍，绝不吃一口辣椒！', {
        title: '斗士道馆馆主 · 神拳小子',
        mood: 'serious',
      }),
      hero('小震馆主真是太自律了！请让我见识圆度市格斗王的真正实力！', 'excited'),
      line('小震', '礼数周全，斗志饱满！那就堂堂正正接下我的一拳吧！', {
        title: '斗士道馆馆主 · 神拳小子',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep16_xiaozhen',
      kind: 'gym',
      label: '斗士道馆考核战',
      opponentName: '小震',
      mapId: 'eco_ice',
      team: [
        { speciesId: 'zhake', level: 47 },
        { speciesId: 'jiqiaodouxiong', level: 49 },
        { speciesId: 'mandouxiongmao', level: 51 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 50,
    },
    postBattleDialogue: [
      line('小震', '呼……好扎实的攻防！是我修行还不够火候，今晚要再加练五百次出拳！', {
        title: '斗士道馆馆主 · 神拳小子',
        mood: 'serious',
      }),
      line('小震', '擦得锃亮的「斗士勋章」交给你了！听说附近的冰雪洞穴常有敏捷的冰系精灵「可乐」出没，去看看吧！', {
        title: '斗士道馆馆主 · 神拳小子',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 16000,
      stamps: 8,
      expAll: 8400,
      badgeId: 'badge_fighter',
      badgeName: '斗士勋章',
      items: [
        { itemId: 'potion_high', count: 3 },
        { itemId: 'donut_large', count: 1 },
      ],
    },
  },

  17: {
    summary: '深入晶莹剔透的冰雪洞穴，邂逅速度惊人、深受训练师喜爱的冰系伙伴「可乐」与它的进化形态「可乐冰」。',
    locations: ['冰雪洞穴'],
    keyNpcs: ['小武'],
    unlocks: ['冰雪洞穴可乐指引'],
    mapId: 'eco_ice',
    dialogue: [
      narrator('穿过圆度市北侧的冰拱门，晶莹的冰棱折射出淡蓝光芒。洞穴深处，一只灵巧的小家伙正踩着冰滑梯飞驰！'),
      line('小武', '嘘——快看那边！那就是全岛训练师都想收服的冰系快攻好手「可乐」呀！进化成「可乐冰」后速度超快！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
      }),
      line('小武', '它好像注意到我们了，你想怎么和它打招呼？', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'normal',
        choices: [
          {
            id: 'c_kele_snack',
            label: '递出一颗香甜的小甜甜圈',
            sublabel: '温柔示好',
            flag: 'kele_greet',
            value: 'snack',
            replyLines: [
              narrator('可乐歪着脑袋嗅了嗅甜甜圈，开心地在冰面上转了两个圈，随后摆出想切磋玩耍的架势！', 'happy'),
            ],
          },
          {
            id: 'c_kele_wave',
            label: '挥手邀它来一场冰上竞速对战',
            sublabel: '爽快邀战',
            flag: 'kele_greet',
            value: 'battle',
            replyLines: [
              narrator('可乐眼里闪出兴奋的光芒，召唤来同伴可乐冰，发出清脆的鸣叫回应你的邀请！', 'excited'),
            ],
          },
        ],
      }),
      line('小武', '来吧！试试可乐与可乐冰的冰系连招，以后也能常来生态区冰雪洞穴收服它哦！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'happy',
      }),
    ],
    battleHook: {
      id: 'story_ep17_kele',
      kind: 'wild',
      label: '冰洞邂逅切磋',
      opponentName: '可乐与可乐冰',
      mapId: 'eco_ice',
      team: [
        { speciesId: 'kele', level: 42 },
        { speciesId: 'kelebing', level: 46 },
      ],
      recommendedLevel: 46,
    },
    postBattleDialogue: [
      narrator('切磋结束后，可乐友善地蹭了蹭你的鞋尖，化作一道淡蓝冰雾欢快地溜进洞穴深处。'),
      line('小武', '哇，冰系招式打飞系、草系、龙系和地面系都超级痛！记得备好高级精灵球，随时回来收服一只可乐吧！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 6500,
      stamps: 4,
      expAll: 6500,
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'donut_mid', count: 3 },
      ],
      notes: ['可在冰雪洞穴野外邂逅并收服可乐'],
    },
  },

  18: {
    summary: '来到古图腾林立的沉阳市，安抚情绪激动的武士螳螂，聆听昆虫馆主阿彻与伙伴的往事，赢取虫群勋章。',
    locations: ['沉阳市', '虫群道馆'],
    keyNpcs: ['阿彻'],
    unlocks: ['沉阳市虫群道馆'],
    mapId: 'eco_bamboo',
    dialogue: [
      narrator('古老的木雕图腾守护着沉阳市。刚走进绿意盎然的虫群道馆，一道翠绿刀光呼啸掠过，阿彻正焦急地安抚一只武士螳螂。'),
      line('阿彻', '冷静下来，老伙计！这里没有坏人！……呼，还好你躲得快，刚才道馆外有奇怪的气息让它紧张起来了。', {
        title: '虫群道馆馆主',
        mood: 'shock',
      }),
      hero('吉格斯馆主托我向你问好！你和武士螳螂感情真好呀。', 'happy'),
      line('阿彻', '谢谢吉格斯叔叔……其实小时候我特别粗心，差点把除虫喷雾当成护发露弄伤它。从那以后我发誓，一定要用全部真心守护它！', {
        title: '虫群道馆馆主',
        mood: 'normal',
      }),
      line('阿彻', '我和螳螂的亲密度是长期积累起来的！来吧，用一场全力以赴的对战帮它把多余的紧张感释放出来！', {
        title: '虫群道馆馆主',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep18_ache',
      kind: 'gym',
      label: '虫群道馆考核战',
      opponentName: '阿彻',
      mapId: 'eco_bamboo',
      team: [
        { speciesId: 'caiqichong', level: 48 },
        { speciesId: 'guailangzhu', level: 50 },
        { speciesId: 'wushitanglang', level: 52 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 51,
    },
    postBattleDialogue: [
      narrator('武士螳螂收起双刃，满意地发出一声低鸣，温柔地把额头贴在阿彻的掌心。'),
      line('阿彻', '太好了，它终于安心啦！这枚「虫群勋章」送给你。对了，训练师协会刚发来急信，说有一份大惊喜要送给你呢！', {
        title: '虫群道馆馆主',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 17000,
      stamps: 8,
      expAll: 9200,
      badgeId: 'badge_bug',
      badgeName: '虫群勋章',
      items: [
        { itemId: 'status_cure', count: 3 },
        { itemId: 'ball_ultra', count: 5 },
      ],
    },
  },

  19: {
    summary: '重要里程碑！训练师协会嘉奖你的出色战绩，特别赠送一只属性克制初始主宠的「第二只主宠」，组成黄金双核心！',
    locations: ['扇贝镇', '蓝星镇'],
    keyNpcs: ['莫老师', '艾米丽'],
    unlocks: ['双主宠并肩阵容'],
    legacyQuestId: 'q4_second_starter',
    mapId: 'lanxing',
    dialogue: [
      narrator('一封烫金火漆印的协会嘉奖函送到了你的手中。莫老师与艾米丽早已带着一只闪耀金光的精灵球等候多时。'),
      line('艾米丽', '恭喜恭喜！听说你连闯这么多座道馆，训练师协会特批了一份额外大礼——第二只初始主宠！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'excited',
      }),
      line('莫老师', '为了帮你补齐队伍的属性短板，这只新伙伴的属性恰好克制你的第一只主宠：选火芯兔赠波波熊，选波波熊赠幼芽鹿，选幼芽鹿赠火芯兔。', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'happy',
      }),
      line('莫老师', '它同样会作为命定伙伴长伴左右，不可放回仓库。准备好迎接新的羁绊了吗？', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'normal',
        choices: [
          {
            id: 'c_starter2_coop',
            label: '让两位主宠互补属性、默契配合！',
            sublabel: '稳健战术',
            flag: 'second_starter_vow',
            value: 'coop',
            replyLines: [
              line('莫老师', '好想法！水火草彼此守望，面对任何道馆都能从容应对。', {
                title: '胜利道馆馆主',
                npcKey: 'mo',
                mood: 'happy',
              }),
            ],
          },
          {
            id: 'c_starter2_care',
            label: '我会像疼爱第一位伙伴一样照顾它！',
            sublabel: '暖心承诺',
            flag: 'second_starter_vow',
            value: 'care',
            replyLines: [
              line('艾米丽', '听听这话，连精灵球都在开心得轻轻晃动呢！', {
                title: '烈焰道馆馆主',
                npcKey: 'emily',
                mood: 'happy',
              }),
            ],
          },
        ],
      }),
      hero('欢迎加入我们的队伍，今后一起变得更强吧！', 'excited'),
    ],
    reward: {
      pearls: 6000,
      stamps: 5,
      grantCounterStarter: true,
      items: [
        { itemId: 'donut_mid', count: 5 },
        { itemId: 'quality_capsule', count: 1 },
      ],
      notes: ['赠送属性克制初始主宠的第二只黄金主宠（若已领取则跳过重复发放）'],
    },
  },

  20: {
    summary: '踏雪前往东北部冰原飞雪市，在晶莹冰雕环绕的冰雪道馆挑战馆主麦克与他的雪卫士，赢取冰雪勋章。',
    locations: ['飞雪市', '冰雪道馆'],
    keyNpcs: ['麦克'],
    unlocks: ['飞雪市冰雪道馆'],
    mapId: 'eco_ice',
    dialogue: [
      narrator('鹅毛大雪纷纷扬扬地落在飞雪市的尖顶屋檐上。冰雪道馆像一座剔透的水晶城堡，馆主麦克正与雪卫士静静守候。'),
      line('麦克', '远道而来的小训练师，外头风雪很大吧？快进道馆暖和一下。', {
        title: '冰雪道馆馆主',
        mood: 'normal',
      }),
      line('麦克', '不过一旦踏上冰面擂台，可就要直面刺骨寒风了。最近东边风声不太平，听说有神秘组织在四处挑战道馆……', {
        title: '冰雪道馆馆主',
        mood: 'serious',
      }),
      line('麦克', '无论将来发生什么，我和雪卫士都会守好这里。来吧，用你们炽热的羁绊融化这片冰雪！', {
        title: '冰雪道馆馆主',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep20_mike',
      kind: 'gym',
      label: '冰雪道馆考核战',
      opponentName: '麦克',
      mapId: 'eco_ice',
      team: [
        { speciesId: 'bingka', level: 50 },
        { speciesId: 'bingzhumaoxiang', level: 52 },
        { speciesId: 'xueweishi', level: 54 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 53,
    },
    postBattleDialogue: [
      line('麦克', '了不起！雪卫士的冰墙竟然被你正面击破了，真是温暖又耀眼的力量！', {
        title: '冰雪道馆馆主',
        mood: 'happy',
      }),
      line('麦克', '收下这枚「冰雪勋章」吧。刚才飞雪市北方的云层忽然泛起金光，好像有传说中的神兽飞过神兽山方向！', {
        title: '冰雪道馆馆主',
        mood: 'normal',
      }),
    ],
    reward: {
      pearls: 18000,
      stamps: 8,
      expAll: 10000,
      badgeId: 'badge_ice',
      badgeName: '冰雪勋章',
      items: [
        { itemId: 'donut_large', count: 2 },
        { itemId: 'ball_ultra', count: 5 },
      ],
    },
  },

  21: {
    summary: '循着飞雪市上空的金色云光登上神兽山，首次邂逅天空霸主「夏鲁鲁」，在晴空法阵上接受神兽的震撼试炼！',
    locations: ['飞雪市近郊', '神兽山'],
    keyNpcs: ['小武'],
    unlocks: ['神兽山试炼'],
    legacyQuestId: 'q8_xialulu_finale',
    mapId: 'shenshou',
    dialogue: [
      narrator('风雪在山巅骤然消散，一片湛蓝晴空铺展在头顶。古老的石阵中央，巨大的金色羽翼缓缓舒展！'),
      line('小武', '天呐……快看！那就是传说中的天空霸主——神兽「夏鲁鲁」！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'shock',
      }),
      narrator('夏鲁鲁发出一声穿透云霄的清鸣，凌厉而高傲的目光稳稳落在你和你的精灵伙伴身上。', 'serious'),
      hero('好强的压迫感……但它的眼睛里没有恶意，像是在考验我们！', 'serious'),
      line('小武', '它正在等你回应呢！你要怎么做？', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'serious',
        choices: [
          {
            id: 'c_xialulu_stand',
            label: '挺直胸膛，堂堂正正迎接试炼',
            sublabel: '勇气回应',
            flag: 'xialulu_first_meet',
            value: 'brave',
            replyLines: [
              narrator('夏鲁鲁微微颔首，周身气流化作金色光环，降落到法阵正中准备迎战！', 'excited'),
            ],
          },
          {
            id: 'c_xialulu_respect',
            label: '向天空霸主行礼，展示伙伴间的信任',
            sublabel: '敬意回应',
            flag: 'xialulu_first_meet',
            value: 'respect',
            replyLines: [
              narrator('夏鲁鲁收起部分狂风，清澈的鸣叫声中多了几分赞许，张开羽翼邀你一战！', 'happy'),
            ],
          },
        ],
      }),
    ],
    battleHook: {
      id: 'story_ep21_xialulu',
      kind: 'boss',
      label: '天空霸主试炼',
      opponentName: '神兽 · 夏鲁鲁',
      mapId: 'shenshou',
      team: [{ speciesId: 'xialulu', level: 58 }],
      recommendedLevel: 56,
    },
    postBattleDialogue: [
      narrator('狂风平息，夏鲁鲁振翅腾空，一片闪耀微光的羽毛悠悠飘落到你的肩头，随后消失在云海尽头。'),
      line('小武', '太不可思议了！我们竟然和神兽夏鲁鲁打了一场！对了，最后一座初代道馆就在最东边的龙东市，我们出发吧！', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
      }),
    ],
    reward: {
      pearls: 22000,
      stamps: 10,
      expAll: 13000,
      title: '逐风见证者',
      items: [
        { itemId: 'ball_ultra', count: 6 },
        { itemId: 'dragon_orb', count: 1 },
      ],
      notes: ['神兽山已留下你的挑战印记'],
    },
  },

  22: {
    summary: '抵达紫雾双塔城龙东市，挑战女忍者馆主木目子集齐十二枚初代勋章，同时听闻神秘组织「极英团」的动向。',
    locations: ['龙东市', '毒雾道馆'],
    keyNpcs: ['木目子'],
    unlocks: ['龙东市毒雾道馆', '极英团篇章'],
    mapId: 'chunlei',
    dialogue: [
      narrator('最东端的龙东市笼罩在淡淡紫雾之中，两座古风高塔直插云霄。一道黑影如旋风般从屋檐落下，稳稳停在你面前。'),
      line('木目子', '站住！来者何人？……哦，是拿了十一枚勋章的挑战者呀。我是飓风一刀斩流的忍者木目子，毒雾道馆馆主！', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'normal',
      }),
      line('木目子', '别因为这里是毒雾道馆就害怕呀——我其实没有表面看上去那么恶毒，其实我很善良！', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'happy',
      }),
      line('木目子', '我 7 岁成为下忍，11 岁升任中忍，一直在等一个青梅竹马的身影……不过最近有群自称「极英团」的人正在城外徘徊。', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'serious',
      }),
      line('木目子', '在他们上门之前，先让我见识一下你的本事吧！准备接招！', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep22_mumuzi',
      kind: 'gym',
      label: '毒雾道馆考核战',
      opponentName: '木目子',
      mapId: 'chunlei',
      team: [
        { speciesId: 'duwoniu', level: 53 },
        { speciesId: 'duyuer', level: 55 },
        { speciesId: 'jixiewuduxie', level: 57 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 56,
    },
    postBattleDialogue: [
      line('木目子', '输得心服口服！恭喜你拿齐第 12 枚勋章——这枚「毒雾勋章」请收好！', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'happy',
      }),
      narrator('话音未落，龙东市城门方向忽然刮起一阵凛冽的超能之风，一场席卷全岛的风暴即将拉开序幕……', 'serious'),
    ],
    reward: {
      pearls: 20000,
      stamps: 10,
      expAll: 12000,
      badgeId: 'badge_poison',
      badgeName: '毒雾勋章',
      title: '巡礼达人',
      items: [
        { itemId: 'status_cure', count: 5 },
        { itemId: 'quality_capsule', count: 1 },
      ],
    },
  },

  23: {
    summary: '拥有金银异色双瞳的超能系训练师阿凯高调现身龙东市，宣告「极英团」反对精灵球、自东向西挑战全岛道馆！',
    locations: ['龙东市'],
    keyNpcs: ['阿凯', '木目子'],
    unlocks: ['第 3 章主线展开'],
    mapId: 'chunlei',
    dialogue: [
      narrator('第 3 章开启！龙东市双塔广场上，披着深色披风的少年缓缓走来，一金一银的奇异双瞳在紫雾中分外耀眼。'),
      line('阿凯', '把自由的精灵装进狭小的精灵球里，这就是所谓光照会引以为傲的传统吗？真是令人失望。', {
        title: '极英团骨干',
        mood: 'serious',
      }),
      line('木目子', '你就是「极英团」的凯大人？我们一直把精灵当成最重要的伙伴，才不是你想的那样！', {
        title: '毒雾道馆馆主 · 女忍者',
        mood: 'shock',
      }),
      line('阿凯', '口说无凭。我们极英团不用精灵球，只与精灵缔结平等的心灵契约！小训练师，你又怎么看？', {
        title: '极英团骨干',
        mood: 'serious',
        choices: [
          {
            id: 'c_kai_protect',
            label: '精灵球是保护伙伴的温暖港湾！',
            sublabel: '反驳阿凯',
            flag: 'kai_debate',
            value: 'protect',
            replyLines: [
              line('阿凯', '呵，天真的回答。既然如此，就用龙东市道馆的胜负来证明谁的道路更强吧。', {
                title: '极英团骨干',
                mood: 'serious',
              }),
            ],
          },
          {
            id: 'c_kai_heart',
            label: '不管哪种方式，关键是真心对待精灵！',
            sublabel: '冷静回应',
            flag: 'kai_debate',
            value: 'heart',
            replyLines: [
              line('阿凯', '哦？倒是有点见识。可惜大多数人早已忘了远古的约定，我们必须用行动唤醒整座趣丸岛！', {
                title: '极英团骨干',
                mood: 'normal',
              }),
            ],
          },
        ],
      }),
      line('阿凯', '第一站就是这里——木目子，明天毒雾道馆见！', {
        title: '极英团骨干',
        mood: 'serious',
      }),
    ],
    reward: {
      pearls: 5000,
      stamps: 3,
      expAll: 4500,
      items: [{ itemId: 'potion_high', count: 2 }],
    },
  },

  24: {
    summary: '阿凯在龙东市击败木目子接管道馆，你也站上擂台迎战这位超能强者，争夺极英团的首枚勋章——异能勋章！',
    locations: ['龙东市', '毒雾道馆'],
    keyNpcs: ['木目子', '阿凯'],
    unlocks: ['龙东市异能道馆'],
    mapId: 'chunlei',
    dialogue: [
      narrator('龙东市道馆内超能波动翻涌，一场惊心动魄的攻防战刚刚落幕。木目子半跪在擂台边，轻抚着体力耗尽的伙伴。'),
      line('木目子', '对不起……超能系太克制毒系了，没能守住道馆……', {
        title: '女忍者',
        mood: 'serious',
      }),
      line('阿凯', '从今天起，龙东市道馆由极英团接管！不过我们绝不伤害任何精灵——休息好了，随时欢迎再来。', {
        title: '极英团 · 异能馆主',
        mood: 'normal',
      }),
      hero('阿凯，我也想亲自挑战你，检验我们之间的羁绊！', 'excited'),
      line('阿凯', '很好！金银之瞳已经看穿你的决心。接下我的超能契约阵容吧！', {
        title: '极英团 · 异能馆主',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep24_kai',
      kind: 'gym',
      label: '异能勋章对决',
      opponentName: '阿凯',
      mapId: 'chunlei',
      team: [
        { speciesId: 'tonglingxiao', level: 55 },
        { speciesId: 'pengkesanbao', level: 57 },
        { speciesId: 'guowangqiaoba', level: 59 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 58,
    },
    postBattleDialogue: [
      line('阿凯', '……唔！竟然正面冲破了我的念力屏障。你和精灵之间的默契，确实与众不同。', {
        title: '极英团 · 异能馆主',
        mood: 'shock',
      }),
      line('阿凯', '这枚「异能勋章」是给强者的认可。记住，我的哥哥詹姆斯和同伴们已经启程，好戏才刚刚开始！', {
        title: '极英团 · 异能馆主',
        mood: 'normal',
      }),
    ],
    reward: {
      pearls: 21000,
      stamps: 10,
      expAll: 13500,
      badgeId: 'badge_elite_psychic',
      badgeName: '异能勋章',
      items: [
        { itemId: 'donut_large', count: 2 },
        { itemId: 'iv_stone', count: 3 },
      ],
    },
  },

  25: {
    summary: '极英团龙骑士「小巨人」提利昂震撼亮相！身材娇小的他却蕴藏惊人龙威，立志骑龙翱翔于群山之上。',
    locations: ['趣丸岛东域山谷'],
    keyNpcs: ['提利昂'],
    unlocks: ['龙骑士线索'],
    mapId: 'eco_bamboo',
    dialogue: [
      narrator('离开龙东市的山谷小路上，一块巨大的风化石碑轰然碎成细沙。烟尘散去，站在碎石前的竟然是一位身材娇小的少年！'),
      line('提利昂', '哼，又用那种惊讶的眼神看我吗？当初加入极英团时，我也只是轻轻一指，就震碎了总部门口的巨碑！', {
        title: '极英团龙骑士 · 小巨人',
        mood: 'serious',
      }),
      hero('好惊人的力量……你也是极英团的成员吗？', 'shock'),
      line('提利昂', '记住我的名字——提利昂！身高的尺子量不出胸怀的大小，真正的强大源自与龙共鸣的心！', {
        title: '极英团龙骑士 · 小巨人',
        mood: 'excited',
      }),
      line('提利昂', '有一天我骑龙高飞，我的身影将比山还大！等我在圆度市站稳脚跟，再来与你一决高下！', {
        title: '极英团龙骑士 · 小巨人',
        mood: 'excited',
      }),
      narrator('说完，提利昂转身跃上高岩，眨眼间便隐没在山雾之中。'),
    ],
    reward: {
      pearls: 5500,
      stamps: 3,
      expAll: 5200,
      items: [{ itemId: 'ev_fruit', count: 3 }],
    },
  },

  26: {
    summary: '龙东市易主的消息传遍全岛！莫老师在扇贝镇紧急召集光照会各位馆主，商讨应对极英团挑战的对策。',
    locations: ['扇贝镇', '胜利道馆'],
    keyNpcs: ['莫老师', '艾米丽', '吉格斯', '希莉娅', 'J 博士'],
    unlocks: ['光照会紧急会议'],
    mapId: 'shanbei',
    dialogue: [
      narrator('扇贝镇胜利道馆从未像今天这般庄重。听说龙东市道馆易主，光照会的馆主们从四面八方赶来汇合。'),
      line('莫老师', '感谢大家连夜赶来。极英团从最东边的龙东市出手，接下来的目标很可能是飞雪市、沉阳市与圆度市。', {
        title: '胜利道馆馆主',
        npcKey: 'mo',
        mood: 'serious',
      }),
      line('艾米丽', '气死我了！连我的拉面都吃不香了！他们凭什么否定我们和精灵的感情呀！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'shock',
      }),
      line('希莉娅', '艾米丽先冷静一点。听说他们并没有伤害精灵，只是坚持用契约代替精灵球……', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'normal',
      }),
      line('吉格斯', '无论理念如何分歧，作为道馆馆主，守住各自城镇的安宁是我们的责任。我会加紧指导阿彻特训。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'serious',
      }),
      line('J 博士', '我也会加快超进化晶核的安全性研究！小训练师，飞雪市那边就拜托你先去提醒麦克啦！', {
        title: '钢烈道馆馆主 · 科学狂人',
        npcKey: 'drj',
        mood: 'excited',
      }),
    ],
    reward: {
      pearls: 6000,
      stamps: 4,
      expAll: 5600,
      items: [{ itemId: 'donut_mid', count: 3 }],
    },
  },

  27: {
    summary: '赶往飞雪市的夜路上，一位身份成谜的蒙面人拦下你的去路，留下耐人寻味的忠告后神秘消失。',
    locations: ['飞雪市近郊'],
    keyNpcs: ['神秘蒙面人'],
    unlocks: ['蒙面人悬念'],
    mapId: 'eco_ice',
    dialogue: [
      narrator('夜色降临，风雪小道旁的路灯微微摇晃。一道戴着银纹面具的高挑身影悄无声息地出现在前方雪坡上。'),
      line('神秘蒙面人', '莫老师看中的少年，脚步别太急了。眼前看到的黑与白，往往只是冰山一角。', {
        title: '身份不明',
        mood: 'serious',
      }),
      hero('你是谁？也是极英团的人吗？', 'shock'),
      line('神秘蒙面人', '阵营的名称并不重要。记住两件事：第一，保护好你手中的超进化晶核；第二，倾听精灵真正的声音。', {
        title: '身份不明',
        mood: 'normal',
      }),
      narrator('一阵旋风卷起漫天雪花，等你重新睁开眼时，雪坡上空无一人，只留下一瓶温热的回复药剂和两行浅浅的脚印。'),
    ],
    reward: {
      pearls: 5800,
      stamps: 3,
      expAll: 5400,
      items: [
        { itemId: 'potion_high', count: 3 },
        { itemId: 'pp_elixir', count: 2 },
      ],
    },
  },

  28: {
    summary: '极英团「牛仔」詹姆斯接管飞雪市冰雪道馆！这位莫老师的昔日同桌虽极度怕冷，却以炽热火焰点燃整座冰城！',
    locations: ['飞雪市', '冰雪道馆'],
    keyNpcs: ['詹姆斯', '麦克'],
    unlocks: ['飞雪市怒炎道馆'],
    mapId: 'eco_ice',
    dialogue: [
      narrator('等你赶到飞雪市时，冰雪道馆屋顶竟然挂起了冒着热气的火盆。一位戴着牛仔帽、裹着厚围巾的男子正边打喷嚏边烤火。'),
      line('詹姆斯', '阿嚏——！真是要命，偏偏派最怕冷的我来守飞雪市！好在来自热炎谷的伙计暖烘烘的！', {
        title: '极英团牛仔 · 怒炎馆主',
        mood: 'normal',
      }),
      line('麦克', '抱歉，我终究还是挡不住火系强攻……詹姆斯其实是阿凯的亲哥哥，听说当年还是莫老师的同桌挚友呢。', {
        title: '前任冰雪馆主',
        mood: 'serious',
      }),
      line('詹姆斯', '哈哈，别提老莫那家伙的糗事啦！他教出来的学生我可得好好考考——打赢一场，身子也能暖和起来！', {
        title: '极英团牛仔 · 怒炎馆主',
        mood: 'excited',
      }),
      line('詹姆斯', '拔枪吧少年！让我用热炎谷的滚烫烈焰融化这片冰原！', {
        title: '极英团牛仔 · 怒炎馆主',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep28_james',
      kind: 'gym',
      label: '怒炎勋章对决',
      opponentName: '牛仔詹姆斯',
      mapId: 'eco_ice',
      team: [
        { speciesId: 'huoguanma', level: 58 },
        { speciesId: 'huotouniu', level: 60 },
        { speciesId: 'yanxiaohu', level: 62 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 60,
    },
    postBattleDialogue: [
      line('詹姆斯', '呼——打完这一架浑身都暖和啦！老莫的眼光还是那么毒辣，真是个不得了的小鬼！', {
        title: '极英团牛仔 · 怒炎馆主',
        mood: 'happy',
      }),
      line('詹姆斯', '接着，这枚「怒炎勋章」送给你！帮我给老莫带句话：等这一切尘埃落定，我们再像学生时代那样痛快比一场！', {
        title: '极英团牛仔 · 怒炎馆主',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 23000,
      stamps: 10,
      expAll: 15000,
      badgeId: 'badge_elite_flame',
      badgeName: '怒炎勋章',
      items: [
        { itemId: 'donut_large', count: 2 },
        { itemId: 'nature_tonic', count: 1 },
      ],
    },
  },

  29: {
    summary: '紧张的攻防间隙，艾米丽悄悄在春雷市为好友希莉娅准备了生日派对，邀你一起送上最暖心的祝福！',
    locations: ['春雷市'],
    keyNpcs: ['希莉娅', '艾米丽', '小武'],
    unlocks: ['好友羁绊回忆'],
    mapId: 'chunlei',
    dialogue: [
      narrator('连日奔波后，春雷市的云端莲花舞台却传来了欢快的音乐声。艾米丽正鬼鬼祟祟地藏在巨大礼盒后面！'),
      line('艾米丽', '嘘——小声点！今天是希莉娅的生日，大家最近都绷得太紧了，一定要给她一个大大惊喜！', {
        title: '烈焰道馆馆主',
        npcKey: 'emily',
        mood: 'happy',
      }),
      line('小武', '气球和彩带我都挂好啦！你打算送希莉娅姐姐什么生日礼物呀？', {
        title: '邻居劲敌',
        npcKey: 'xiaowu',
        mood: 'excited',
        choices: [
          {
            id: 'c_celia_flower',
            label: '一束春雷山谷的清晨风铃花',
            sublabel: '清新祝福',
            flag: 'celia_birthday_gift',
            value: 'flower',
            replyLines: [
              line('希莉娅', '哇——花瓣上还带着露珠呢！比舞台聚光灯还要美，太谢谢你啦！', {
                title: '森林道馆馆主 · 百变天后',
                npcKey: 'celia',
                mood: 'happy',
              }),
            ],
          },
          {
            id: 'c_celia_cake',
            label: '亲手装饰的甜甜圈生日蛋糕',
            sublabel: '甜蜜祝福',
            flag: 'celia_birthday_gift',
            value: 'cake',
            replyLines: [
              line('希莉娅', '好香呀！为了这份心意，今天暂时不管体重和偶像包袱啦——艾米丽别偷吃草莓！', {
                title: '森林道馆馆主 · 百变天后',
                npcKey: 'celia',
                mood: 'excited',
              }),
            ],
          },
        ],
      }),
      line('希莉娅', '能有你们这样的好朋友，是我今年收到最棒的礼物！无论未来有什么考验，我们都要笑着一起面对！', {
        title: '森林道馆馆主 · 百变天后',
        npcKey: 'celia',
        mood: 'happy',
      }),
      narrator('欢笑声飘荡在云海之上，所有人都收下了甜甜的生日点心，重新充满勇气。'),
    ],
    reward: {
      pearls: 8800,
      stamps: 5,
      expAll: 7200,
      items: [
        { itemId: 'donut_large', count: 2 },
        { itemId: 'quality_capsule', count: 1 },
      ],
    },
  },

  30: {
    summary: '白金港突现急报！光照会四强珊瑚船长一人独战极英团詹姆斯与阿凯兄弟，你及时赶到并肩挡下联手攻势！',
    locations: ['白金港'],
    keyNpcs: ['珊瑚', '詹姆斯', '阿凯'],
    unlocks: ['白金港联手防卫'],
    mapId: 'route15',
    dialogue: [
      narrator('白金港码头浪花翻腾！阿凯与詹姆斯兄弟并肩立于栈桥之上，与铁血船长珊瑚针锋相对。'),
      line('珊瑚', '哈哈哈！两个小辈一起上老夫也不怕！想动白金港，先问过我的海浪！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'excited',
      }),
      line('詹姆斯', '船长，我们兄弟只是来打个招呼，顺便掂量掂量光照会四强的分量！', {
        title: '极英团牛仔',
        mood: 'normal',
      }),
      line('阿凯', '哥，别大意——又有熟悉的小训练师赶来支援了。正好，一并试试我们的双人节奏！', {
        title: '极英团骨干',
        mood: 'serious',
      }),
      hero('珊瑚船长，我来帮你一起守住码头！', 'excited'),
    ],
    battleHook: {
      id: 'story_ep30_brothers',
      kind: 'boss',
      label: '阿凯兄弟遭遇战',
      opponentName: '詹姆斯 & 阿凯',
      mapId: 'route15',
      team: [
        { speciesId: 'huotouniu', level: 60 },
        { speciesId: 'tonglingxiao', level: 62 },
      ],
      recommendedLevel: 61,
    },
    postBattleDialogue: [
      line('詹姆斯', '啧啧，一老一小配合得真默契！今天就到此为止吧，阿凯，咱们撤！', {
        title: '极英团牛仔',
        mood: 'happy',
      }),
      line('珊瑚', '哼，跑得倒快！多亏你及时赶到，小子！沉阳市那边好像也有动静，快去看看阿彻吧！', {
        title: '海浪道馆馆主 · 热血船长',
        mood: 'happy',
      }),
    ],
    reward: {
      pearls: 16000,
      stamps: 7,
      expAll: 11800,
      items: [
        { itemId: 'ball_ultra', count: 5 },
        { itemId: 'potion_high', count: 3 },
      ],
    },
  },

  31: {
    summary: '极英团强敌莫里克即将造访沉阳市，吉格斯亲自陪伴阿彻与武士螳螂在竹林间展开艰苦的战前密训。',
    locations: ['沉阳市', '绿竹林'],
    keyNpcs: ['阿彻', '吉格斯'],
    unlocks: ['虫群道馆战前准备'],
    mapId: 'eco_bamboo',
    dialogue: [
      narrator('清晨的薄雾还未散去，沈阳城外的绿竹林里便传来接连不断的劈风声。阿彻与武士螳螂已浑身汗水。'),
      line('吉格斯', '呼吸放慢，阿彻！对方擅长飞行系强攻，正好克制虫系——越是逆风局，越要保持冷静！', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'serious',
      }),
      line('阿彻', '呼……呼……我明白，吉格斯叔叔！这是爸爸留下的虫群道馆，无论来的人是谁，我都一定要拼尽全力！', {
        title: '虫群道馆馆主',
        mood: 'serious',
      }),
      hero('阿彻，我们一起陪你热身吧！有武士螳螂在，你一定不会退缩的！', 'excited'),
      line('吉格斯', '来，先喝口热茶歇一歇。记住，胜负只是一时的，能昂首挺胸走出赛场才是真正的成长。', {
        title: '大地道馆馆主',
        npcKey: 'jiggs',
        mood: 'happy',
      }),
      line('阿彻', '嗯！我和武士螳螂准备好了，回道馆迎接挑战吧！', {
        title: '虫群道馆馆主',
        mood: 'excited',
      }),
    ],
    reward: {
      pearls: 7500,
      stamps: 4,
      expAll: 8600,
      items: [
        { itemId: 'ev_fruit', count: 4 },
        { itemId: 'donut_mid', count: 3 },
      ],
    },
  },

  32: {
    summary: '豪爽狂人莫里克造访沉阳市虫群道馆！他竟是阿彻失踪父亲的莫逆之交，却因信念不同与故人之子展开震撼对决！',
    locations: ['沉阳市', '虫群道馆'],
    keyNpcs: ['阿彻', '莫里克'],
    unlocks: ['沉阳市飞鹰道馆', '第 4 章预告'],
    mapId: 'eco_bamboo',
    dialogue: [
      narrator('第 3 章压轴之战打响！一名体格魁梧、扛着大包裹的豪爽男子大步踏进虫群道馆，外号「莫三吃」的他最爱大快朵颐。'),
      line('莫里克', '哈哈哈，一晃眼阿彻都长这么高啦！当年我和你老爸可是最铁的兄弟——莫里克说到做到，今天绝不放水！', {
        title: '极英团狂人 · 莫三吃',
        mood: 'excited',
      }),
      line('阿彻', '莫里克叔叔！就算你是爸爸的老朋友，我也不会把道馆拱手相让！上吧，武士螳螂！', {
        title: '虫群道馆馆主',
        mood: 'serious',
      }),
      narrator('翠绿双刃与狂风之翼在图腾柱间激烈碰撞！阿彻虽拼到最后一刻，仍不敌飞行系猛攻，虫群道馆由莫里克暂行接管。'),
      line('莫里克', '好小子，有你老爸当年的骨气！现在轮到旁边这位一直握紧拳头的小训练师了——莫里克说到做到，赢了我就能拿走飞鹰勋章！', {
        title: '极英团 · 飞鹰馆主',
        mood: 'excited',
      }),
    ],
    battleHook: {
      id: 'story_ep32_molike',
      kind: 'gym',
      label: '飞鹰勋章对决',
      opponentName: '莫里克',
      mapId: 'eco_bamboo',
      team: [
        { speciesId: 'feiyibao', level: 60 },
        { speciesId: 'akuyao', level: 62 },
        { speciesId: 'dukuyao', level: 64 },
      ],
      forbidItemsAndRun: true,
      recommendedLevel: 63,
    },
    postBattleDialogue: [
      line('莫里克', '痛快！真是一场值得连吃三大碗饭的好对决！这枚「飞鹰勋章」给你，莫里克说到做到！', {
        title: '极英团 · 飞鹰馆主',
        mood: 'happy',
      }),
      line('阿彻', '总有一天，我会带着更强的武士螳螂堂堂正正赢回来，还要找到爸爸的下落！', {
        title: '虫群道馆馆主',
        mood: 'serious',
      }),
      narrator('龙东、飞雪、沈阳三城风波暂歇，而圆度市与更广阔的趣丸岛上，第 4 章的精彩冒险正蓄势待发……'),
    ],
    reward: {
      pearls: 26000,
      stamps: 12,
      expAll: 18000,
      badgeId: 'badge_elite_flying',
      badgeName: '飞鹰勋章',
      title: '逆风勇者',
      items: [
        { itemId: 'donut_large', count: 3 },
        { itemId: 'quality_capsule', count: 1 },
      ],
    },
  },
};

// Clean, kid-friendly preview summaries + optional battleHooks/rewards/choices for Chapters 4–9 (seq 33..90)
const PREVIEW_META_BY_SEQ = {
  33: {
    summary: '在圆度市的雪夜里，总是昂首挺胸的小巨人提利昂罕见地吐露了不为人知的心事与往事。',
    teaser: ['提利昂', '别误会，我只是被风雪迷了眼睛……成为龙骑士的路上，没有人能一直不回头看。'],
  },
  34: {
    summary: '提利昂携强悍草系契约伙伴挑战圆度市斗士道馆，与自律武痴小震展开正面交锋！',
    teaser: ['小震', '无论对手是谁，学武之人都绝不退后半步！'],
    battle: { id: 'story_ep34_tyrion', kind: 'gym', label: '丛林勋章预览战', opponentName: '提利昂', team: [{ speciesId: 'lvyanjuxi', level: 65 }], recommendedLevel: 65, forbidItemsAndRun: true },
  },
  35: {
    summary: '活泼调皮的少女小乔来到空志镇，她正是天才飞行员橙子多年的欢喜死对头！',
    teaser: ['橙子', '哇呀！你怎么也跑到空志镇来啦？'],
  },
  36: {
    summary: '看似无忧无虑的小乔其实藏着一道棘手难题，她与橙子尘封已久的心结渐渐浮出水面。',
    teaser: ['小乔', '才不是想找你帮忙呢……只是这件事有点麻烦啦。'],
  },
  37: {
    summary: '昔日死对头在空志镇飓风道馆正面较量，冰霜与狂风交织出耀眼火花！',
    teaser: ['小乔', '这一次，我要堂堂正正用冰霜之力赢过你！'],
    battle: { id: 'story_ep37_xiaoqiao', kind: 'gym', label: '冰霜勋章预览战', opponentName: '小乔', team: [{ speciesId: 'keruika', level: 66 }], recommendedLevel: 66, forbidItemsAndRun: true },
  },
  38: {
    summary: '海浪拍打白金港码头，珊瑚船长的亲传弟子「快嘴」骇克意外重返故地。',
    teaser: ['珊瑚', '哼，臭小子，这么久不见终于舍得回白金港了？'],
  },
  39: {
    summary: '白金港突发意外！珊瑚船长最疼爱的孙子小杰忽然失去踪影，全港紧急搜寻线索。',
    teaser: ['珊瑚', '小杰！无论谁带走了小杰，老夫一定要把整个港口翻个底朝天！'],
  },
  40: {
    summary: '担心孙子安危的珊瑚船长情绪失控，海浪道馆外骤起滔天巨浪，众人设法安抚船长并查明真相。',
    teaser: ['珊瑚', '别拦着我！海浪啊，替我找出小杰在哪里！'],
  },
  41: {
    summary: '接连数座道馆迎来极英团挑战，光照会馆主们再度聚首召开秘密会议，商议破局之策。',
    teaser: ['莫老师', '各位，面对步步紧逼的局势，我们必须守住彼此的信任。', 'mo'],
  },
  42: {
    summary: '千钧一发之际，莫老师的王牌伙伴觉醒超进化姿态「狒狒王」，震撼出击！',
    teaser: ['莫老师', '狒狒王，展示真正守护伙伴的力量吧！', 'mo'],
    battle: { id: 'story_ep42_feifeiwang', kind: 'boss', label: '超进化狒狒王试炼', opponentName: '狒狒王', npcKey: 'mo', team: [{ speciesId: 'feifeiwang', level: 68 }], recommendedLevel: 68 },
  },
  43: {
    summary: '20 号公路上调皮捣蛋的流流与茫茫闹出大动静，莫名躁动的气氛让沿途精灵也紧张起来。',
    teaser: ['旁白', '20 号公路的尘土飞扬，两个熟悉的捣蛋鬼正抱着头四处乱窜……', 'narrator'],
  },
  44: {
    summary: '超进化究竟是祝福还是双刃剑？J 博士、张博士与莫老师展开了一场发人深省的大讨论。',
    teaser: ['张博士', '力量越强大，越需要倾听精灵伙伴的内心感受。', 'drzhang'],
  },
  45: {
    summary: '超进化能量意外失衡，扇贝镇上的狒狒王一度情绪暴走，众人合力唤醒它的理智！',
    teaser: ['莫老师', '醒醒吧，老伙计！我一直站在你身边！', 'mo'],
    battle: { id: 'story_ep45_rampage', kind: 'boss', label: '安抚暴走狒狒王', opponentName: '暴走狒狒王', npcKey: 'mo', team: [{ speciesId: 'feifeiwang', level: 70 }], recommendedLevel: 70 },
  },
  46: {
    summary: '一场小小的误会引发了意料之外的出走风波，少年们在寻找同伴的途中学会换位思考。',
    teaser: ['小武', '快分头找找吧，天黑之前一定要把大家安全带回来！', 'xiaowu'],
  },
  47: {
    summary: '白金港迎来水系巅峰师徒对决！珊瑚船长与亲传弟子骇克全力相搏，浪花见证了两代强者的传承。',
    teaser: ['珊瑚', '把老夫教你的本事全都使出来吧，骇克！'],
    battle: { id: 'story_ep47_haike', kind: 'gym', label: '波浪勋章预览战', opponentName: '骇克', team: [{ speciesId: 'tingjianjing', level: 70 }], recommendedLevel: 70, forbidItemsAndRun: true },
  },
  48: {
    summary: '重整旗鼓的光照会馆主们团结一心，决定主动出击查清岛上异常能量的源头。',
    teaser: ['莫老师', '这一次，轮到我们并肩向前迈步了！', 'mo'],
  },
  49: {
    summary: '夜空骤然暗淡，传说中的神秘恶系精灵「梦魇」首次降临趣丸岛，令人屏息！',
    teaser: ['旁白', '银月被紫黑云雾遮蔽，传说精灵的身影在夜风中若隐若现……', 'narrator'],
    battle: { id: 'story_ep49_mengyan', kind: 'boss', label: '传说精灵初遇', opponentName: '暗夜传说强敌', team: [{ speciesId: 'baersa', level: 72 }], recommendedLevel: 72 },
  },
  50: {
    summary: '面对来势汹汹的传说精灵梦魇，极英团的阿凯与詹姆斯兄弟罕见联手，奋力迎敌！',
    teaser: ['詹姆斯', '阿凯，背靠背！这一次咱们兄弟可不能输！'],
    battle: { id: 'story_ep50_vs_mengyan', kind: 'boss', label: '夜幕协力战', opponentName: '暗夜传说强敌', team: [{ speciesId: 'baersa', level: 73 }], recommendedLevel: 73 },
  },
  51: {
    summary: '电光四射的西映市迎来宿命重逢！摇滚馆主翎迎战多年宿敌古斯特，天雷道馆火花四溅。',
    teaser: ['翎', '终于肯现身了吗，古斯特？这场对决我等了很久！'],
    battle: { id: 'story_ep51_gust', kind: 'gym', label: '怒雷勋章预览战', opponentName: '古斯特', team: [{ speciesId: 'jingdianlingyang', level: 72 }], recommendedLevel: 72, forbidItemsAndRun: true },
  },
  52: {
    summary: '逆境之中羁绊爆发！翎的王牌闪电猎犬在漫天雷鸣里觉醒全新力量，化作雷霆战犬！',
    teaser: ['翎', '听见这声雷鸣了吗？这就是属于我们的最强摇滚！'],
    battle: { id: 'story_ep52_leiyunao', kind: 'boss', label: '雷霆觉醒试炼', opponentName: '雷云獒', team: [{ speciesId: 'leiyunao', level: 74 }], recommendedLevel: 74 },
  },
  53: {
    summary: '一道疾风掠过赛番市高塔，极英团忍者阿痕正式参上！他似乎与木目子的往事息息相关……',
    teaser: ['阿痕', '赛番市的钢烈道馆，就由我来会一会吧。'],
  },
  54: {
    summary: '又一位传说精灵「拉提修」现身山谷，炽热的格斗气息震撼四周！',
    teaser: ['旁白', '大地随着沉稳的脚步声微微震动，传说中的斗者降临眼前！', 'narrator'],
    battle: { id: 'story_ep54_latixiu', kind: 'boss', label: '传说斗者试炼', opponentName: '斗魂强敌', team: [{ speciesId: 'xiongmaodaxia', level: 75 }], recommendedLevel: 75 },
  },
  55: {
    summary: '忍者阿痕携钢系王牌挑战赛番市钢烈道馆，与 J 博士展开钢铁与智慧的巅峰较量！',
    teaser: ['J 博士', '和平需要我来支持！钢铁之间的碰撞绝不会含糊！', 'drj'],
    battle: { id: 'story_ep55_ahen', kind: 'gym', label: '金钢勋章预览战', opponentName: '阿痕', team: [{ speciesId: 'ciligange', level: 75 }], recommendedLevel: 75, forbidItemsAndRun: true },
  },
  56: {
    summary: '一位白发苍苍却气度非凡的神秘老人悄然路过，只用一句话便点醒了迷茫的少年们。',
    teaser: ['神秘老人', '风起于青萍之末，真正的高手懂得顺势而为呀，呵呵呵。'],
  },
  57: {
    summary: '春雷市飘起不安的乌云，擅长出奇制胜的极英团骨干阿南带着狡黠笑容悄然登场。',
    teaser: ['阿南', '云海上的莲花舞台真漂亮呀，不知道希莉娅小姐喜欢惊喜吗？'],
  },
  58: {
    summary: '识破对手小动作的翎赶来春雷市助阵，用出人意料的巧妙计策打乱了极英团的节奏！',
    teaser: ['翎', '哼，跟我玩节奏变化？完全没必要担心，看我的吧！'],
  },
  59: {
    summary: '空志镇蓝天之上再现奇迹！橙子的飞行系伙伴突破极限，展开青羽大鹏般的苍穹之翼！',
    teaser: ['橙子', '飞得更高吧，伙伴！让整片天空记住我们的航线！'],
    battle: { id: 'story_ep59_dapeng', kind: 'boss', label: '苍穹觉醒试炼', opponentName: '恰克斯', team: [{ speciesId: 'qiakesi', level: 76 }], recommendedLevel: 76 },
  },
  60: {
    summary: '春雷市莲花舞台迎来激烈交锋！百变天后希莉娅迎战恶系训练师阿南，全力守护森林道馆。',
    teaser: ['希莉娅', '就算灯光暗下，我也绝不会停止歌唱与战斗！', 'celia'],
    battle: { id: 'story_ep60_anan', kind: 'gym', label: '邪恶勋章预览战', opponentName: '阿南', team: [{ speciesId: 'gangtiejialulu', level: 76 }], recommendedLevel: 76, forbidItemsAndRun: true },
  },
  61: {
    summary: '在掌声与信任的照耀下，希莉娅的奈奈花绽放出璀璨绿光，迎来华丽的超进化时刻！',
    teaser: ['希莉娅', '绽放吧，奈奈花！奏响最动人的森林安可曲！', 'celia'],
    battle: { id: 'story_ep61_caojing', kind: 'boss', label: '花冠觉醒试炼', opponentName: '草晶兽', npcKey: 'celia', team: [{ speciesId: 'caojingshou', level: 77 }], recommendedLevel: 77 },
  },
  62: {
    summary: '接连的道馆挑战背后似乎藏着更宏大的目标，极英团下一步的动向逐渐浮出水面。',
    teaser: ['阿凯', '一切都在按计划推进，接下来就看七节镇了。'],
  },
  63: {
    summary: '暮色笼罩七节镇群山，极英团鬼系骨干欧若拉如雾中幽影般神秘现身。',
    teaser: ['欧若拉', '山间的薄雾，最适合上演一场安静的捉迷藏了……'],
  },
  64: {
    summary: '七节镇怪事的真相揭晓！欧若拉现身大地道馆，与沉稳的吉格斯展开奇幻诡谲的对决。',
    teaser: ['吉格斯', '咔嚓——哪怕藏在影子里，我的镜头也能捕捉到你的破绽！', 'jiggs'],
    battle: { id: 'story_ep64_aurora', kind: 'gym', label: '鬼怪勋章预览战', opponentName: '欧若拉', team: [{ speciesId: 'nanguafeijiang', level: 78 }], recommendedLevel: 78, forbidItemsAndRun: true },
  },
  65: {
    summary: '群山轰鸣，大地回应着吉格斯多年的守望！坚甲伙伴觉醒超进化，化身威严的大地之王！',
    teaser: ['吉格斯', '像山岳一样不动如山吧，老伙计！', 'jiggs'],
    battle: { id: 'story_ep65_earthking', kind: 'boss', label: '大地之王试炼', opponentName: '岩甲龟', npcKey: 'jiggs', team: [{ speciesId: 'yanjiagui', level: 79 }], recommendedLevel: 79 },
  },
  66: {
    summary: '神兽山云海翻涌，光照会与极英团同时登上山巅，围绕守护神兽展开激烈争锋！',
    teaser: ['莫老师', '绝不能让神兽山的宁静被打破！', 'mo'],
  },
  67: {
    summary: '极英团核心成员在暗处召开密会，成员之间对于行动方式似乎也出现了微妙分歧。',
    teaser: ['詹姆斯', '记住我们的初衷，是为了精灵的幸福，而不是伤害任何人。'],
  },
  68: {
    summary: '翻开泛黄的旧相册，摄影大师吉格斯讲述了自己年轻时旅行、结识阿彻父亲的温暖往事。',
    teaser: ['吉格斯', '每一张照片里，都住着一段不愿忘记的约定。', 'jiggs'],
  },
  69: {
    summary: '实验室警报忽然变成欢快的乐声！J 博士在超进化研究中取得了里程碑式的伟大发现！',
    teaser: ['J 博士', '成功啦！只要心意相通，超进化晶核就能保持完全稳定！', 'drj'],
  },
  70: {
    summary: '褪去狡黠伪装的阿南静静望着春雷市的云海，诉说自己当初选择加入极英团的真正理由。',
    teaser: ['阿南', '每个人心里，都有一只拼命想要保护的精灵吧……'],
  },
  71: {
    summary: '随着 J 博士的成果传遍全岛，越来越多训练师与伙伴共鸣觉醒，趣丸岛掀起超进化热潮！',
    teaser: ['J 博士', '这是属于人类与精灵携手前进的新时代！', 'drj'],
  },
  72: {
    summary: '晴空之下，神兽夏鲁鲁一族的「夏库库」展开羽翼，古老而温暖的云端记忆浮现眼前。',
    teaser: ['旁白', '风声轻轻诉说着遥远年代里，人类与天空守护者并肩飞翔的故事……', 'narrator'],
    battle: { id: 'story_ep72_xiakuku', kind: 'boss', label: '夏库库回忆试炼', opponentName: '夏库库', team: [{ speciesId: 'xiakuku', level: 80 }], recommendedLevel: 80 },
  },
  73: {
    summary: '察觉实验室附近有人窥探，看似糊涂的 J 博士巧妙布下机关，来了个精彩的将计就计！',
    teaser: ['J 博士', '哼哼，我煮手表只是偶然，论动脑筋我可是天才博士！', 'drj'],
  },
  74: {
    summary: '短暂的平静被打破，极英团悄然酝酿新的行动，趣丸岛东西两域再度响起警钟。',
    teaser: ['小武', '听说那边又有新动静了，我们快去打听清楚吧！', 'xiaowu'],
  },
  75: {
    summary: '阿凯独自登上神兽山，试图用「心灵契约」的信念说服高傲的神兽夏库库站在自己一边。',
    teaser: ['阿凯', '夏库库，你难道不渴望彻底自由的天空吗？'],
    battle: { id: 'story_ep75_xiakuku', kind: 'boss', label: '云巅交锋试炼', opponentName: '夏库库', team: [{ speciesId: 'xiakuku', level: 82 }], recommendedLevel: 82 },
  },
  76: {
    summary: '海雾弥漫的水域出现罕见的「毒素海豹」，训练师们齐心协力展开保护与安抚行动！',
    teaser: ['小武', '小心它喷出的紫色泡泡，带好异常解除剂哦！', 'xiaowu'],
    battle: { id: 'story_ep76_dusuhaibao', kind: 'boss', label: '毒素海豹遭遇战', opponentName: '毒素海豹', team: [{ speciesId: 'dusuhaibao', level: 82 }], recommendedLevel: 82 },
  },
  77: {
    summary: '趣丸岛迎来热闹非凡的周年庆典！彩灯与烟花之下，却隐约藏着一份神秘邀请函。',
    teaser: ['艾米丽', '哇，庆典广场有好多好吃的拉面和彩球！咦，这封信是谁寄来的？', 'emily'],
  },
  78: {
    summary: '神兽山爆发激战，夏库库在重重围攻下体力耗尽暂时退场，众人决心守护它的安危。',
    teaser: ['旁白', '漫天羽毛随风飘散，天空的守护者暂时收起了疲惫的双翼……', 'narrator'],
    battle: { id: 'story_ep78_xiakuku', kind: 'boss', label: '守护夏库库之战', opponentName: '夏库库', team: [{ speciesId: 'xiakuku', level: 83 }], recommendedLevel: 83 },
  },
  79: {
    summary: '先前那位深不可测的神秘老人终于揭晓名号——传说中的前辈大师「六代目」正式现身！',
    teaser: ['六代目', '年轻人们，真正的修行现在才刚开始呢。'],
  },
  80: {
    summary: '极英团智囊军师尼古拉儒雅登场！造访蓝星镇的他与艾米丽初次交锋，举止温和却深藏韬略。',
    teaser: ['尼古拉', '久仰蓝星镇马戏团大名，艾米丽馆主的拉面手艺想必也一样出色。', 'nicola'],
    battle: { id: 'story_ep80_nicola', kind: 'rival', label: '尼古拉初遇战', opponentName: '尼古拉', npcKey: 'nicola', team: [{ speciesId: 'tisitan', level: 82 }], recommendedLevel: 82 },
  },
  81: {
    summary: '军师尼古拉以巧思接管蓝星镇道馆，并向你抛出直击心灵的拷问：精灵球与心灵契约，你更相信哪一方？',
    teaser: ['尼古拉', '无论精灵球还是契约，请告诉我——你如何看待人类与精灵的羁绊？', 'nicola'],
    legacyQuestId: 'q7_elite_philosophy',
    battle: {
      id: 'story_ep81_nicola_gym',
      kind: 'gym',
      label: '契约道馆考核战',
      opponentName: '尼古拉',
      npcKey: 'nicola',
      gymId: 'gym_elite_nicola',
      team: [
        { speciesId: 'jianjiashou', level: 42 },
        { speciesId: 'tisitan', level: 44 },
        { speciesId: 'kaiyangui', level: 45, isShiny: true },
      ],
      recommendedLevel: 45,
      forbidItemsAndRun: true,
    },
    choices: [
      {
        id: 'c_philo_ball',
        label: '守护精灵球：它是保护与携手冒险的港湾',
        sublabel: '光照会信念',
        flag: 'philosophy',
        value: 'pokeball',
        replyLines: [
          line('尼古拉', '坦率而坚定的回答。决定精灵球温度的，正是握住它的那双手。', {
            title: '极英团军师',
            npcKey: 'nicola',
            mood: 'happy',
          }),
        ],
      },
      {
        id: 'c_philo_contract',
        label: '认同心灵契约：平等并肩才是真正的自由',
        sublabel: '极英团信念',
        flag: 'philosophy',
        value: 'contract',
        replyLines: [
          line('尼古拉', '令人动容的共鸣。只要彼此信任，无需任何束缚也能同行万里。', {
            title: '极英团军师',
            npcKey: 'nicola',
            mood: 'happy',
          }),
        ],
      },
    ],
  },
  82: {
    summary: '冷静观察尼古拉的一举一动后，你与伙伴们敏锐察觉到他缜密布局中露出的细微破绽！',
    teaser: ['艾米丽', '咦？等等！尼古拉刚才那句话好像故意留了线索给我们呀！', 'emily'],
  },
  83: {
    summary: '光照会核心莫老师与极英团军师尼古拉在夕阳下正面会面，两位智者的长谈牵动全岛命运。',
    teaser: ['莫老师', '尼古拉，你真正想守护的东西，究竟是什么？', 'mo'],
  },
  84: {
    summary: '第 9 章启幕！精灵诊所里出现了一位行为古怪的「病人」，机智的兽医一眼看穿其中玄机。',
    teaser: ['旁白', '诊所门铃清脆作响，一场啼笑皆非又暗藏线索的相遇开始了……', 'narrator'],
  },
  85: {
    summary: '为了守护挚友与全岛的和平，百变天后希莉娅暂别聚光灯，带着超进化伙伴果断出击支援！',
    teaser: ['希莉娅', '这一次，我要为所有相信我们的伙伴而战！', 'celia'],
  },
  86: {
    summary: '面对截然不同的立场，昔日形影不离的好友爆发激烈争吵，彼此却依然牵挂着对方。',
    teaser: ['小武', '明明大家都是为了精灵好，为什么非要走到对立面呢……', 'xiaowu'],
  },
  87: {
    summary: '独自站在蓝星镇夜风中的尼古拉陷入沉思，在组织使命与内心善意之间反复权衡。',
    teaser: ['尼古拉', '棋局已至终盘……真的能找到让双方都不受伤的走法吗？', 'nicola'],
  },
  88: {
    summary: '莫老师与詹姆斯、珊瑚与骇克——师徒与挚友的羁绊在决战前夜闪耀出最动人的光芒。',
    teaser: ['莫老师', '无论走上哪条路，你永远是我最珍视的同桌好友。', 'mo'],
  },
  89: {
    summary: '全岛的目光齐聚扇贝镇！神秘首领诺亚步入广场，最终决战的钟声一触即发！',
    teaser: ['莫老师', '终于来了吗，诺亚。扇贝镇胜利道馆，绝不退让！', 'mo'],
  },
  90: {
    summary: '诺亚携传说龙系王牌降临扇贝镇胜利道馆，与莫老师展开震撼全岛的巅峰终战！',
    teaser: ['诺亚', '见证吧！属于全新契约的时代，即将从这里开启！'],
    battle: { id: 'story_ep90_noah', kind: 'gym', label: '龙怪勋章预览战', opponentName: '诺亚', team: [{ speciesId: 'yagusi', level: 88 }, { speciesId: 'zhenyagusi', level: 90 }], recommendedLevel: 90, forbidItemsAndRun: true },
  },
};

function cleanUnlockText(raw, ep) {
  if (ep.badgeAwarded) {
    const city = ep.locations.find((l) => !l.includes('道馆')) || '';
    const cleanCity = city ? cleanLocation(city) : '';
    if (ep.chapter >= 3 && raw.includes('易主')) {
      return `${cleanCity}${ep.badgeAwarded}挑战`.trim();
    }
  }
  return raw
    .replace(/（.*?）/g, '')
    .replace(/#\d+/g, '')
    .replace(/二代道馆\s*/g, '极英团道馆')
    .replace(/·/g, '')
    .trim();
}

function buildPreviewEpisode(rawEp, id, label, code, prevEpisodeId) {
  const meta = PREVIEW_META_BY_SEQ[rawEp.seq];
  if (!meta) {
    throw new Error(`Missing PREVIEW_META_BY_SEQ for seq ${rawEp.seq} (${rawEp.title})`);
  }
  const locations = (rawEp.locations || []).map(cleanLocation).filter(Boolean);
  const keyNpcs = (rawEp.keyNpcs || []).map(cleanNpcName).filter(Boolean);
  const mapId = inferMapId(locations);

  const [tSpeaker, tText, tNpcKeyRaw] = meta.teaser;
  const tNpcKey =
    tNpcKeyRaw ||
    (tSpeaker === '旁白' ? 'narrator' : NPC_NAME_TO_KEY[tSpeaker]);

  const dialogue = [
    narrator(`【${label} · ${rawEp.title}】${meta.summary}`),
    line(tSpeaker, tText, {
      npcKey: tNpcKey,
      mood: tSpeaker === '旁白' ? 'normal' : 'serious',
      choices: meta.choices,
    }),
    narrator('本节完整剧情与挑战正在筹备中，敬请期待后续开启！'),
  ];

  let battleHook = null;
  if (meta.battle) {
    battleHook = {
      id: meta.battle.id,
      kind: meta.battle.kind,
      label: meta.battle.label,
      opponentName: meta.battle.opponentName,
      ...(meta.battle.npcKey ? { npcKey: meta.battle.npcKey } : {}),
      ...(meta.battle.gymId ? { gymId: meta.battle.gymId } : {}),
      ...(mapId ? { mapId } : {}),
      team: meta.battle.team,
      ...(meta.battle.forbidItemsAndRun ? { forbidItemsAndRun: true } : {}),
      recommendedLevel: meta.battle.recommendedLevel,
    };
  }

  let reward = null;
  if (rawEp.badgeAwarded) {
    const badgeId = BADGE_ID_BY_NAME[rawEp.badgeAwarded];
    if (!badgeId) throw new Error(`Unknown badge name: ${rawEp.badgeAwarded}`);
    reward = {
      pearls: 20000 + (rawEp.chapter - 3) * 2000,
      stamps: 10 + (rawEp.chapter >= 7 ? 2 : 0),
      expAll: 16000 + (rawEp.chapter - 3) * 2500,
      badgeId,
      badgeName: rawEp.badgeAwarded,
      items: [{ itemId: 'donut_large', count: 2 }],
    };
  } else if (meta.battle) {
    reward = {
      pearls: 12000 + (rawEp.chapter - 3) * 1500,
      stamps: 6,
      expAll: 12000 + (rawEp.chapter - 3) * 1800,
      items: [{ itemId: 'ball_ultra', count: 5 }],
    };
  } else {
    reward = {
      pearls: 6000 + (rawEp.chapter - 3) * 800,
      stamps: 3,
      expAll: 6500 + (rawEp.chapter - 3) * 900,
    };
  }

  const unlocks = (rawEp.unlocks || [])
    .map((u) => cleanUnlockText(u, rawEp))
    .filter(Boolean);

  return {
    id,
    seq: rawEp.seq,
    chapter: rawEp.chapter,
    episode: rawEp.episode,
    code,
    label,
    title: rawEp.title.trim(),
    arc: rawEp.arc,
    playable: false,
    confidence: rawEp.confidence,
    summary: meta.summary,
    ...(mapId ? { mapId } : {}),
    locations,
    keyNpcs,
    badgeAwarded: rawEp.badgeAwarded ?? null,
    unlocks,
    dialogue,
    battleHook,
    reward,
    prevEpisodeId,
    ...(meta.legacyQuestId ? { legacyQuestId: meta.legacyQuestId } : {}),
  };
}

function loadValidSpeciesIds() {
  const ids = new Set();
  for (const rel of ['src/data/sprites.ts', 'src/data/spritesV3Imported.ts']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const re = /\bid:\s*'([a-z0-9_]+)'/g;
    let m;
    while ((m = re.exec(content)) !== null) {
      ids.add(m[1]);
    }
  }
  return ids;
}

function loadValidItemIds() {
  const content = fs.readFileSync(path.join(ROOT, 'src/data/world.ts'), 'utf8');
  const start = content.indexOf('const ITEM_LIST');
  const end = content.indexOf('export const ITEMS');
  const slice = start >= 0 && end > start ? content.slice(start, end) : content;
  const ids = new Set();
  const re = /\bid:\s*'([a-z0-9_]+)'/g;
  let m;
  while ((m = re.exec(slice)) !== null) {
    ids.add(m[1]);
  }
  return ids;
}

function assertCleanCopy(text, where) {
  if (typeof text !== 'string') return;
  if (text.includes('**') || text.includes('`')) {
    throw new Error(`Raw markdown found in ${where}: ${text}`);
  }
  const metaHit = text.match(FORBIDDEN_META_RE);
  if (metaHit) {
    throw new Error(`forbiddenMeta "${metaHit[0]}" in ${where}: ${text}`);
  }
  const extraHit = text.match(EXTRA_COPY_HYGIENE_RE);
  if (extraHit) {
    throw new Error(`Copy hygiene hit "${extraHit[0]}" in ${where}: ${text}`);
  }
  const emojiHit = text.match(EMOJI_RE);
  if (emojiHit) {
    throw new Error(`Native emoji "${emojiHit[0]}" in ${where}: ${text}`);
  }
}

function validateDialogueLines(lines, prefix) {
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const where = `${prefix}[${i}]`;
    assertCleanCopy(ln.speaker, `${where}.speaker`);
    if (ln.speakerTitle) assertCleanCopy(ln.speakerTitle, `${where}.speakerTitle`);
    assertCleanCopy(ln.text, `${where}.text`);
    if (
      ln.npcKey !== undefined &&
      ln.npcKey !== 'player' &&
      ln.npcKey !== 'narrator' &&
      !VALID_NPC_KEYS.has(ln.npcKey)
    ) {
      throw new Error(`Invalid npcKey "${ln.npcKey}" at ${where}`);
    }
    if (ln.choices) {
      for (let ci = 0; ci < ln.choices.length; ci += 1) {
        const ch = ln.choices[ci];
        assertCleanCopy(ch.label, `${where}.choices[${ci}].label`);
        if (ch.sublabel) assertCleanCopy(ch.sublabel, `${where}.choices[${ci}].sublabel`);
        if (ch.replyLines) {
          validateDialogueLines(ch.replyLines, `${where}.choices[${ci}].replyLines`);
        }
      }
    }
  }
}

function compile() {
  const raw = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const rawEpisodes = [...raw.episodes].sort((a, b) => a.seq - b.seq);

  if (rawEpisodes.length !== 90) {
    throw new Error(`Expected 90 episodes in spec, got ${rawEpisodes.length}`);
  }

  const validSpecies = loadValidSpeciesIds();
  const validItems = loadValidItemIds();

  // Verify every NpcKey portrait PNG exists on disk
  for (const key of VALID_NPC_KEYS) {
    const pngPath = path.join(ROOT, `public/assets/npcs/${key}.png`);
    if (!fs.existsSync(pngPath)) {
      throw new Error(`Missing NPC portrait file: public/assets/npcs/${key}.png`);
    }
  }

  // Track duplicate originalBaikeLabel & duplicate chapter-episode keys cleanly
  const seenIds = new Set();
  const seenCodes = new Set();
  const seenLabels = new Set();
  const chapterCounters = new Map();
  let duplicateBaikeLabelCount = 0;
  const seenBaikeLabels = new Set();

  const episodes = [];
  let prevId = null;

  for (const rawEp of rawEpisodes) {
    const ch = rawEp.chapter;
    const nextIdx = (chapterCounters.get(ch) ?? 0) + 1;
    chapterCounters.set(ch, nextIdx);

    if (rawEp.originalBaikeLabel) {
      if (seenBaikeLabels.has(rawEp.originalBaikeLabel)) {
        duplicateBaikeLabelCount += 1;
      }
      seenBaikeLabels.add(rawEp.originalBaikeLabel);
    }

    // Disambiguate episode number continuously within chapter (resolves Ch.6 dup 第5节 & Ch.9 triple 第5节)
    const normalizedEpNum = nextIdx;
    const id = `ep-${String(rawEp.seq).padStart(2, '0')}`;

    let code = String(rawEp.code || (ch === 0 ? `0-${normalizedEpNum}` : `${ch}-${normalizedEpNum}`));
    if (seenCodes.has(code)) {
      let suffix = 97; // 'a'
      while (seenCodes.has(`${code}${String.fromCharCode(suffix)}`)) suffix += 1;
      code = `${code}${String.fromCharCode(suffix)}`;
    }

    const label =
      ch === 0
        ? normalizedEpNum === 1
          ? '引子'
          : '序章'
        : `第${ch}章 第${normalizedEpNum}节`;

    if (seenIds.has(id)) throw new Error(`Duplicate episode id: ${id}`);
    if (seenLabels.has(label)) throw new Error(`Duplicate episode label: ${label}`);
    seenIds.add(id);
    seenCodes.add(code);
    seenLabels.add(label);

    if (!VALID_CONFIDENCES.has(rawEp.confidence)) {
      throw new Error(`Invalid confidence "${rawEp.confidence}" on seq ${rawEp.seq}`);
    }
    if (!VALID_ARCS.has(rawEp.arc)) {
      throw new Error(`Invalid arc "${rawEp.arc}" on seq ${rawEp.seq}`);
    }

    let episodeObj;
    const full = FULL_SCRIPTS_BY_SEQ[rawEp.seq];
    if (ch <= 3) {
      if (!full) throw new Error(`Missing full script for Ch.${ch} seq ${rawEp.seq}`);
      episodeObj = {
        id,
        seq: rawEp.seq,
        chapter: ch,
        episode: normalizedEpNum,
        code,
        label,
        title: rawEp.title.trim(),
        arc: rawEp.arc,
        playable: true,
        confidence: rawEp.confidence,
        summary: full.summary,
        ...(full.mapId ? { mapId: full.mapId } : {}),
        locations: full.locations,
        keyNpcs: full.keyNpcs,
        badgeAwarded: rawEp.badgeAwarded ?? null,
        unlocks: full.unlocks,
        dialogue: full.dialogue,
        ...(full.battleHook ? { battleHook: full.battleHook } : { battleHook: null }),
        ...(full.postBattleDialogue ? { postBattleDialogue: full.postBattleDialogue } : {}),
        ...(full.reward ? { reward: full.reward } : { reward: null }),
        prevEpisodeId: prevId,
        ...(full.legacyQuestId ? { legacyQuestId: full.legacyQuestId } : {}),
      };
    } else {
      episodeObj = buildPreviewEpisode(
        { ...rawEp, episode: normalizedEpNum },
        id,
        label,
        code,
        prevId,
      );
    }

    // Strict structural & asset verification
    if (episodeObj.mapId && !VALID_MAP_IDS.has(episodeObj.mapId)) {
      throw new Error(`Invalid mapId "${episodeObj.mapId}" on ${id}`);
    }
    assertCleanCopy(episodeObj.label, `${id}.label`);
    assertCleanCopy(episodeObj.title, `${id}.title`);
    assertCleanCopy(episodeObj.summary, `${id}.summary`);
    for (const loc of episodeObj.locations) assertCleanCopy(loc, `${id}.locations`);
    for (const npc of episodeObj.keyNpcs) assertCleanCopy(npc, `${id}.keyNpcs`);
    if (episodeObj.badgeAwarded) assertCleanCopy(episodeObj.badgeAwarded, `${id}.badgeAwarded`);
    for (const u of episodeObj.unlocks) assertCleanCopy(u, `${id}.unlocks`);

    validateDialogueLines(episodeObj.dialogue, `${id}.dialogue`);
    if (episodeObj.postBattleDialogue) {
      validateDialogueLines(episodeObj.postBattleDialogue, `${id}.postBattleDialogue`);
    }

    if (episodeObj.battleHook) {
      const bh = episodeObj.battleHook;
      assertCleanCopy(bh.label, `${id}.battleHook.label`);
      assertCleanCopy(bh.opponentName, `${id}.battleHook.opponentName`);
      if (bh.npcKey && !VALID_NPC_KEYS.has(bh.npcKey)) {
        throw new Error(`Invalid battleHook.npcKey "${bh.npcKey}" on ${id}`);
      }
      if (bh.mapId && !VALID_MAP_IDS.has(bh.mapId)) {
        throw new Error(`Invalid battleHook.mapId "${bh.mapId}" on ${id}`);
      }
      if (!Array.isArray(bh.team) || bh.team.length === 0) {
        throw new Error(`Empty battleHook.team on ${id}`);
      }
      for (const member of bh.team) {
        if (!validSpecies.has(member.speciesId)) {
          throw new Error(`Unknown speciesId "${member.speciesId}" on ${id}`);
        }
        const spritePng = path.join(ROOT, `public/assets/sprites/${member.speciesId}.png`);
        if (!fs.existsSync(spritePng)) {
          throw new Error(`Missing sprite PNG for "${member.speciesId}" on ${id}`);
        }
      }
    }

    if (episodeObj.reward) {
      const rw = episodeObj.reward;
      if (rw.badgeName) assertCleanCopy(rw.badgeName, `${id}.reward.badgeName`);
      if (rw.title) assertCleanCopy(rw.title, `${id}.reward.title`);
      if (rw.notes) {
        for (const note of rw.notes) assertCleanCopy(note, `${id}.reward.notes`);
      }
      if (rw.items) {
        for (const it of rw.items) {
          if (!validItems.has(it.itemId)) {
            throw new Error(`Unknown itemId "${it.itemId}" on ${id}`);
          }
        }
      }
    }

    episodes.push(episodeObj);
    prevId = id;
  }

  // Build chapter summaries (chapters 0..9)
  const chapters = [];
  for (let ch = 0; ch <= 9; ch += 1) {
    const meta = CHAPTER_META[ch];
    const chEps = episodes.filter((e) => e.chapter === ch);
    assertCleanCopy(meta.code, `chapter[${ch}].code`);
    assertCleanCopy(meta.title, `chapter[${ch}].title`);
    assertCleanCopy(meta.subtitle, `chapter[${ch}].subtitle`);
    chapters.push({
      chapter: ch,
      code: meta.code,
      title: meta.title,
      subtitle: meta.subtitle,
      arc: meta.arc,
      episodeIds: chEps.map((e) => e.id),
      episodeCount: chEps.length,
      playableCount: chEps.filter((e) => e.playable).length,
      badges: chEps.map((e) => e.badgeAwarded).filter(Boolean),
    });
  }

  const legacyQuestMap = {};
  for (const ep of episodes) {
    if (ep.legacyQuestId) {
      legacyQuestMap[ep.legacyQuestId] = ep.id;
    }
  }

  const playableCount = episodes.filter((e) => e.playable).length;
  const ch1To3Playable = episodes.filter((e) => e.chapter >= 1 && e.chapter <= 3 && e.playable).length;
  const battleHookCount = episodes.filter((e) => e.battleHook !== null && e.battleHook !== undefined).length;
  const badgeCount = episodes.filter((e) => e.badgeAwarded !== null).length;

  // Format deterministic TypeScript output (split by chapter sections for readability)
  const chapterBlocks = chapters.map((ch) => {
    const chEps = episodes.filter((e) => e.chapter === ch.chapter);
    const serialized = chEps.map((ep) => JSON.stringify(ep, null, 2)).join(',\n');
    return `  // ---------- ${ch.code}：${ch.title}（${chEps.length} 节） ----------\n${indent(serialized, 2)}`;
  });

  const tsOutput = [
    '/*',
    ' * AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.',
    ' * Generated deterministically by scripts/compile-story-spec.mjs',
    ' * Source: research/spec/story_9chapters.json',
    ' * Re-run: node scripts/compile-story-spec.mjs',
    ' */',
    "import type { StoryChapter, StoryEpisode } from '../../shared/protocol.ts';",
    '',
    `export const STORY_TOTAL_EPISODES = ${episodes.length} as const;`,
    `export const STORY_PLAYABLE_EPISODES = ${playableCount} as const;`,
    `export const STORY_TOTAL_BADGES = ${badgeCount} as const;`,
    '',
    `export const STORY_CHAPTERS: readonly StoryChapter[] = ${JSON.stringify(chapters, null, 2)};`,
    '',
    'export const STORY_EPISODES: readonly StoryEpisode[] = [',
    chapterBlocks.join(',\n\n'),
    '];',
    '',
    'export const STORY_EPISODE_BY_ID: Readonly<Record<string, StoryEpisode>> = Object.freeze(',
    '  Object.fromEntries(STORY_EPISODES.map((ep) => [ep.id, ep])),',
    ');',
    '',
    'export const STORY_CHAPTER_BY_NUMBER: Readonly<Record<number, StoryChapter>> = Object.freeze(',
    '  Object.fromEntries(STORY_CHAPTERS.map((ch) => [ch.chapter, ch])),',
    ');',
    '',
    `export const STORY_LEGACY_QUEST_MAP: Readonly<Record<string, string>> = Object.freeze(${JSON.stringify(legacyQuestMap, null, 2)});`,
    '',
    'export function getStoryEpisode(episodeId: string): StoryEpisode | undefined {',
    '  return STORY_EPISODE_BY_ID[episodeId];',
    '}',
    '',
    'export function getStoryChapterEpisodes(chapter: number): readonly StoryEpisode[] {',
    '  return STORY_EPISODES.filter((ep) => ep.chapter === chapter);',
    '}',
    '',
  ].join('\n');

  return {
    tsOutput,
    stats: {
      totalEpisodes: episodes.length,
      uniqueIds: seenIds.size,
      chapters: chapters.length,
      playableCount,
      ch1To3Playable,
      previewCount: episodes.length - playableCount,
      battleHookCount,
      badgeCount,
      duplicateBaikeLabelCount,
      legacyMappings: Object.keys(legacyQuestMap).length,
    },
  };
}

function indent(str, spaces) {
  const pad = ' '.repeat(spaces);
  return str
    .split('\n')
    .map((ln) => pad + ln)
    .join('\n');
}

const { tsOutput, stats } = compile();

if (CHECK_MODE) {
  if (!fs.existsSync(OUT_PATH)) {
    console.error(`[compile-story-spec] FAIL: missing ${path.relative(ROOT, OUT_PATH)}`);
    process.exit(1);
  }
  const current = fs.readFileSync(OUT_PATH, 'utf8');
  if (current !== tsOutput) {
    console.error(
      `[compile-story-spec] FAIL: ${path.relative(ROOT, OUT_PATH)} is stale. Run: node scripts/compile-story-spec.mjs`,
    );
    process.exit(1);
  }
  console.log(
    `[compile-story-spec] CHECK OK: ${stats.totalEpisodes} episodes (${stats.uniqueIds} unique IDs), ${stats.chapters} chapters, ${stats.playableCount} playable (ch1-3: ${stats.ch1To3Playable}/30), ${stats.previewCount} preview, ${stats.battleHookCount} battle hooks, ${stats.badgeCount} badges, ${stats.duplicateBaikeLabelCount} duplicate source labels normalized.`,
  );
} else {
  fs.writeFileSync(OUT_PATH, tsOutput, 'utf8');
  console.log(
    `[compile-story-spec] WROTE ${path.relative(ROOT, OUT_PATH)} (${Buffer.byteLength(tsOutput, 'utf8')} bytes): ${stats.totalEpisodes} episodes (${stats.uniqueIds} unique IDs), ${stats.chapters} chapters, ${stats.playableCount} playable (ch1-3: ${stats.ch1To3Playable}/30), ${stats.previewCount} preview, ${stats.battleHookCount} battle hooks, ${stats.badgeCount} badges, ${stats.duplicateBaikeLabelCount} duplicate source labels normalized.`,
  );
}
