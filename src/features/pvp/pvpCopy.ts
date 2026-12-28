import { preEvolutionMap } from '../../data/exp1Species.ts';
import { PLAYABLE_SPECIES as ALL_SPECIES, SPECIES } from '../../data/sprites.ts';
import { SKILLS } from '../../data/skills.ts';
import type { BattleStatKey, NatureDef, StatKey } from '../../data/types.ts';
import type {
  PvpBotDifficulty,
  PvpMatchEndReason,
  PvpMode,
  PvpRatingNote,
  PvpShieldSnapshot,
  TownMirrorSparRewardInfo,
} from '../../../shared/protocol.ts';
import { PVP_BOT_DAILY_RATED_LIMIT, PVP_BOT_RATING_CAP } from '../../../shared/protocol.ts';

export const PVP_STAT_META: ReadonlyArray<{
  key: StatKey;
  label: string;
  short: string;
  color: string;
}> = [
  { key: 'hp', label: '体力', short: '体', color: '#4ADE80' },
  { key: 'atk', label: '攻击', short: '攻', color: '#FB923C' },
  { key: 'def', label: '防御', short: '防', color: '#FACC15' },
  { key: 'spatk', label: '特攻', short: '特攻', color: '#C084FC' },
  { key: 'spdef', label: '特防', short: '特防', color: '#38BDF8' },
  { key: 'spd', label: '速度', short: '速', color: '#FB7185' },
];

export const PVP_BATTLE_STAT_SHORT: Record<BattleStatKey, string> = {
  atk: '攻',
  def: '防',
  spatk: '特攻',
  spdef: '特防',
  spd: '速',
};

export const PVP_MODE_COPY: Record<
  PvpMode,
  {
    title: string;
    badge: string;
    summary: string;
    ruleLine: string;
  }
> = {
  ranked_fair: {
    title: '公平天梯',
    badge: '赛季积分',
    summary: '全员统一 100 级、满个体 31，自由搭配精灵、性格、招式与努力值，不计护符与时装加成，不消耗背包珍珠。',
    ruleLine: '统一 100 级 · 满个体 31 · 不计护符与时装加成',
  },
  casual_free: {
    title: '自由切磋',
    badge: '真实背包',
    summary: '派出你亲自培养的随身精灵切磋较量，完整保留原等级、异色光彩、五皇冠品阶与护符加成，不计时装加成。',
    ruleLine: '随身精灵原等级切磋 · 保留护符 · 不计时装加成',
  },
};

export const TOWN_MIRROR_SPAR_RULE_COPY =
  '原等级切磋按原等级与养成面板对战，不计时装加成；公平 100 级统一百级满个体，不计护符与时装。';

export function formatNatureOption(n: NatureDef): string {
  if (!n.plus || !n.minus) return `${n.name}（均衡）`;
  const plusLabel = PVP_STAT_META.find((s) => s.key === n.plus)?.label ?? '';
  const minusLabel = PVP_STAT_META.find((s) => s.key === n.minus)?.label ?? '';
  const pctPlus = Math.round((n.plusMult - 1) * 100);
  const pctMinus = Math.round((1 - n.minusMult) * 100);
  return `${n.name}（+${pctPlus}%${plusLabel} / -${pctMinus}%${minusLabel}）`;
}

export function formatShieldLabel(kind: PvpShieldSnapshot['kind']): string {
  switch (kind) {
    case 'holy':
      return '圣盾';
    case 'focus':
      return '聚气';
    case 'charge':
      return '蓄气';
    case 'guard':
    default:
      return '护盾';
  }
}

export function formatEndReason(reason: PvpMatchEndReason, isWinner: boolean, isDraw: boolean): string {
  if (isDraw) {
    switch (reason) {
      case 'forfeit':
        return '双方同时选择认输，握手言和。';
      case 'disconnect_timeout':
        return '双方均断线超时，本局记为平局。';
      default:
        return '双方激战至最后一刻，难分高下！';
    }
  }
  switch (reason) {
    case 'ko':
      return isWinner ? '对手所有精灵均已失去战斗能力！' : '你的随身精灵已全部失去战斗能力。';
    case 'forfeit':
      return isWinner ? '对手主动认输，你赢得本场胜利！' : '你已主动认输，下次再接再厉！';
    case 'disconnect_timeout':
      return isWinner ? '对手断线超过 30 秒未归，系统判定你获胜！' : '断线超过 30 秒未能重连，系统判定落败。';
    case 'cancelled':
      return '本场对战已取消。';
    default:
      return '本场对战已结束。';
  }
}

export function formatBotDifficultyLabel(difficulty?: PvpBotDifficulty): string {
  switch (difficulty) {
    case 'novice':
      return '新手陪练';
    case 'veteran':
      return '高阶镜像';
    case 'standard':
    default:
      return '常规镜像';
  }
}

export function stripBotPrefix(nickname: string): string {
  return nickname.replace(/^【(?:镜像AI|城镇留影)】\s*/, '').trim() || '联盟守门员';
}

export function formatLastActiveAgoZh(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '近期活跃';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '近期活跃';
  const diffMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 5) return '刚刚活跃';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return '1 个月前';
}

export function formatTownMirrorRewardSummary(reward: TownMirrorSparRewardInfo): string {
  if (reward.pearlsGranted > 0) {
    return `获得切磋鼓励奖励 +${reward.pearlsGranted} 珍珠 · 今日留影奖励 ${reward.dailyRewardedCount}/${reward.dailyRewardLimit}`;
  }
  if (reward.targetAlreadyRewarded) {
    return `今日已领过该训练师留影奖励（${reward.dailyRewardedCount}/${reward.dailyRewardLimit}），可继续自由切磋`;
  }
  if (reward.dailyCapReached) {
    return `今日留影切磋奖励已领完（${reward.dailyRewardedCount}/${reward.dailyRewardLimit}），可继续自由切磋`;
  }
  return `今日留影奖励 ${reward.dailyRewardedCount}/${reward.dailyRewardLimit}`;
}

export function formatMatchRatingNote(info: {
  mode: PvpMode;
  ratingNote?: PvpRatingNote;
  isFriendRoom?: boolean;
  isTownMirror?: boolean;
  isBotMatch?: boolean;
  dailyBotRatedUsed?: number;
  dailyBotRatedLimit?: number;
}): string | null {
  if (info.isTownMirror || info.ratingNote === 'town_mirror') {
    return '城镇留影切磋 · 零排位分影响';
  }
  if (info.isFriendRoom || info.ratingNote === 'friend_room') {
    return '好友约战不计排位分';
  }
  if (info.mode === 'casual_free') {
    return null;
  }
  switch (info.ratingNote) {
    case 'bot_cap_1300':
      return `已达 ${PVP_BOT_RATING_CAP} 冲榜段位，AI 对局仅作练习不计排位分`;
    case 'bot_daily_limit': {
      const limit = info.dailyBotRatedLimit ?? PVP_BOT_DAILY_RATED_LIMIT;
      return `今日 AI 计分场次已用完（${limit}/${limit}），本局仅作练习`;
    }
    case 'bot_half': {
      const used = info.dailyBotRatedUsed ?? 1;
      const limit = info.dailyBotRatedLimit ?? PVP_BOT_DAILY_RATED_LIMIT;
      return `镜像 AI 折半计分 · 今日已计 ${used}/${limit} 场（${PVP_BOT_RATING_CAP} 分封顶）`;
    }
    default:
      return null;
  }
}

export function formatDurationZh(durationMs: number): string {
  const sec = Math.max(1, Math.round(durationMs / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min <= 0) return `${rem} 秒`;
  return `${min} 分 ${rem} 秒`;
}

export function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function hpBarColor(ratio: number): string {
  if (ratio > 0.5) return 'linear-gradient(180deg, #86EFAC 0%, #22C55E 60%, #15803D 100%)';
  if (ratio > 0.22) return 'linear-gradient(180deg, #FDE047 0%, #EAB308 60%, #A16207 100%)';
  return 'linear-gradient(180deg, #FCA5A5 0%, #EF4444 60%, #991B1B 100%)';
}

const PRE_EVO_CLIENT = preEvolutionMap(ALL_SPECIES);

/** Collect all legal moves a species can equip at `level` (including pre-evolution moves). */
export function getClientLegalSkillPool(speciesId: string, level = 100): string[] {
  if (!SPECIES[speciesId]) return [];
  const lv = Math.max(1, Math.min(100, Math.floor(level)));
  const visited = new Set<string>();
  const stack = [speciesId];
  const ordered: string[] = [];
  const seenSkills = new Set<string>();

  while (stack.length > 0) {
    const curId = stack.pop();
    if (!curId || visited.has(curId)) continue;
    visited.add(curId);
    const sp = SPECIES[curId];
    if (!sp) continue;

    let addedForForm = false;
    for (const entry of sp.learnset) {
      if (entry.level <= lv && SKILLS[entry.skillId]) {
        addedForForm = true;
        if (!seenSkills.has(entry.skillId)) {
          seenSkills.add(entry.skillId);
          ordered.push(entry.skillId);
        }
      }
    }
    if (!addedForForm && sp.learnset.length > 0) {
      const first = sp.learnset[0];
      if (first && SKILLS[first.skillId] && !seenSkills.has(first.skillId)) {
        seenSkills.add(first.skillId);
        ordered.push(first.skillId);
      }
    }
    const prevs = PRE_EVO_CLIENT.get(curId);
    if (prevs) {
      for (const pid of prevs) {
        if (!visited.has(pid)) stack.push(pid);
      }
    }
  }

  return ordered;
}
