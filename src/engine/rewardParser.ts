import { SPECIES } from '../data/sprites.ts';
import { ITEMS } from '../data/world.ts';

export type RewardEntryKind =
  | 'pearls'
  | 'stamps'
  | 'vouchers'
  | 'item'
  | 'sprite'
  | 'costume'
  | 'title'
  | 'exp'
  | 'ev'
  | 'misc';

export interface RewardCelebrationEntry {
  kind: RewardEntryKind;
  label: string;
  amount?: string | number;
  itemId?: string;
  speciesId?: string;
  isShiny?: boolean;
  rarity?: 'normal' | 'rare' | 'legend';
  badge?: string;
}

export interface RewardCelebrationPayload {
  title?: string;
  subtitle?: string;
  entries: RewardCelebrationEntry[];
  ctaLabel?: string;
}

const ITEM_ID_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.values(ITEMS).map((it) => [it.name, it.id]),
);

// Shorthand aliases frequently used in sign-in / milestone / goal / mail reward copy
const ITEM_SHORTHAND_ALIASES: ReadonlyArray<[string, string]> = [
  ['普通球', 'ball_normal'],
  ['高级球', 'ball_great'],
  ['超级球', 'ball_ultra'],
  ['大师球', 'ball_master'],
  ['精灵球', 'ball_normal'],
  ['初级回复药', 'potion_small'],
  ['中级回复药', 'potion_mid'],
  ['高级回复药', 'potion_high'],
  ['恢复药', 'potion_small'],
  ['回复药', 'potion_small'],
  ['升级大餐', 'dish_levelup'],
  ['还原卡', 'restore_card'],
  ['白银蛋', 'egg_silver'],
  ['黄金蛋', 'egg_gold'],
];

// Sorted longest-first so "高级精灵球" / "高级球" match before "精灵球"
const ITEM_MATCH_CANDIDATES: ReadonlyArray<[string, string]> = [
  ...Array.from(ITEM_ID_BY_NAME.entries()),
  ...ITEM_SHORTHAND_ALIASES.filter(([, id]) => Boolean(ITEMS[id])),
].sort((a, b) => b[0].length - a[0].length);

const REWARD_TRIGGER_RE =
  /(?:已领取|一键领取|领取成功|领取完成|签到成功|共获|获赠|获得(?:了)?|收获(?:了)?|领养(?:了)?|兑换成功|抽中(?:了)?|恭喜|解锁(?:了)?|到手|送你|赠予|答对|全部完成|达成|收下|购买成功)/;

const NON_REWARD_GUARD_RE =
  /(?:失败|不足|已领过|明天再来|请先|无法|上限|满员|满了|还没|未达|取消|网络|保存|同步|已删除|已放生|已替换|已切换|已关闭|已开启|已隐藏|已显示|已设置)/;

let cachedSpeciesByName: Map<string, { id: string; name: string }> | null = null;
function findSpeciesByName(name: string): { id: string; name: string } | null {
  if (!cachedSpeciesByName) {
    cachedSpeciesByName = new Map();
    for (const sp of Object.values(SPECIES)) {
      if (sp?.id && sp?.name) {
        cachedSpeciesByName.set(sp.name, { id: sp.id, name: sp.name });
      }
    }
  }
  return cachedSpeciesByName.get(name) ?? null;
}

/**
 * Parse player-facing reward toast text into structured reward celebration tiles.
 * Returns null for non-reward status, warning, or error strings.
 */
export function parseRewardToastText(raw: string): RewardCelebrationPayload | null {
  const text = String(raw || '').trim();
  if (!text || !REWARD_TRIGGER_RE.test(text) || NON_REWARD_GUARD_RE.test(text)) {
    return null;
  }

  const entries: RewardCelebrationEntry[] = [];
  const seen = new Set<string>();

  const pushUnique = (entry: RewardCelebrationEntry) => {
    const key = `${entry.kind}:${entry.itemId ?? entry.speciesId ?? entry.label}:${entry.amount ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  const pearlMatch =
    text.match(/[+＋]?\s*(\d[\d,]*)\s*(?:颗)?珍珠/) ||
    text.match(/珍珠\s*[+＋×xX]\s*(\d[\d,]*)/);
  if (pearlMatch) {
    const num = Number(pearlMatch[1].replace(/,/g, ''));
    if (num > 0) {
      pushUnique({
        kind: 'pearls',
        label: '珍珠',
        amount: num,
        rarity: num >= 5000 ? 'rare' : 'normal',
      });
    }
  }

  const stampMatch =
    text.match(/[+＋]?\s*(\d[\d,]*)\s*(?:张|枚)?(?:比尔)?邮票/) ||
    text.match(/(?:比尔)?邮票\s*[+＋×xX]\s*(\d[\d,]*)/);
  if (stampMatch) {
    const num = Number(stampMatch[1].replace(/,/g, ''));
    if (num > 0) {
      pushUnique({
        kind: 'stamps',
        label: '比尔邮票',
        amount: num,
        rarity: num >= 5 ? 'rare' : 'normal',
      });
    }
  }

  const voucherMatch =
    text.match(/[+＋]?\s*(\d[\d,]*)\s*(?:张)?(?:活动)?重置券/) ||
    text.match(/(?:活动)?重置券\s*[+＋×xX]\s*(\d[\d,]*)/);
  if (voucherMatch) {
    const num = Number(voucherMatch[1].replace(/,/g, ''));
    if (num > 0) {
      pushUnique({
        kind: 'vouchers',
        label: '活动重置券',
        amount: num,
        rarity: 'rare',
      });
    }
  }

  const expMatch = text.match(/[+＋]\s*(\d[\d,]*)\s*(?:点)?经验/);
  if (expMatch) {
    const num = Number(expMatch[1].replace(/,/g, ''));
    if (num > 0) {
      pushUnique({ kind: 'exp', label: '精灵经验', amount: num });
    }
  }

  const evMatch = text.match(/[+＋]\s*(\d[\d,]*)\s*(?:点)?努力值/);
  if (evMatch) {
    const num = Number(evMatch[1].replace(/,/g, ''));
    if (num > 0) {
      pushUnique({ kind: 'ev', label: '努力值', amount: num });
    }
  }

  const matchedItemIds = new Set<string>();
  let remainingForItems = text;
  for (const [alias, itemId] of ITEM_MATCH_CANDIDATES) {
    if (matchedItemIds.has(itemId) || !remainingForItems.includes(alias)) continue;
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const afterRe = new RegExp(`(?:[「【])?${escaped}(?:[」】])?\\s*[×xX+＋]\\s*(\\d+)`);
    const beforeRe = new RegExp(
      `[+＋]?\\s*(\\d+)\\s*(?:个|颗|瓶|张|枚|份|把)?\\s*(?:[「【])?${escaped}(?:[」】])?`,
    );
    const mAfter = remainingForItems.match(afterRe);
    const mBefore = remainingForItems.match(beforeRe);
    const qty = Number((mAfter?.[1] ?? mBefore?.[1]) || 1);
    const itemDef = ITEMS[itemId];
    const rarity =
      itemId === 'ball_master' ||
      itemId === 'mega_core' ||
      itemId === 'egg_gold' ||
      itemId === 'quality_capsule'
        ? 'legend'
        : (itemDef?.pricePearls ?? 0) >= 2000
          ? 'rare'
          : 'normal';
    matchedItemIds.add(itemId);
    // Strip the matched substring so shorter aliases (e.g. "精灵球") don't re-match inside "高级精灵球"
    remainingForItems = remainingForItems.replace(new RegExp(escaped, 'g'), ' ');
    pushUnique({
      kind: 'item',
      itemId,
      label: itemDef?.name ?? alias,
      amount: qty > 0 ? `×${qty}` : '×1',
      rarity,
    });
  }

  const bracketMatches = text.matchAll(/[「【]([^」】]{1,12})[」】]/g);
  for (const m of bracketMatches) {
    const candidate = m[1];
    if (ITEM_ID_BY_NAME.has(candidate)) continue;
    const sp = findSpeciesByName(candidate);
    if (sp) {
      pushUnique({
        kind: 'sprite',
        speciesId: sp.id,
        label: sp.name,
        isShiny: /异色|闪光|5品|五品/.test(text),
        badge: /异色|闪光/.test(text) ? '异色' : '新伙伴',
        rarity: /异色|闪光|传说|黄金/.test(text) ? 'legend' : 'rare',
      });
    }
  }

  if (entries.length === 0) return null;

  return {
    title: /新伙伴|领养|迎回|加入/.test(text) ? '迎来新伙伴！' : '恭喜获得！',
    subtitle: text,
    entries: entries.slice(0, 6),
    ctaLabel: '开心收下！',
  };
}
