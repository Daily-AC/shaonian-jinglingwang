/**
 * Pure turn choreography planner & visual-state projection for V2 PixiJS+GSAP PVP battles.
 *
 * Consumes structured server-authoritative `PvpTurnEvent[]` so the PixiJS battle stage
 * plays full elemental animations, impact-synced HP drops, faints, and switch-ins
 * without fragile text regexes or premature state snapping.
 */

import { ALL_SKILLS, getSkill } from '../../data/skills.ts';
import type { SkillDef, SpriteInstance, StatusEffect } from '../../data/types.ts';
import { createSpriteInstance, isSpriteShiny } from '../../engine/core.ts';
import type {
  PvpBattleSnapshot,
  PvpPetSnapshot,
  PvpSelfPetSnapshot,
  PvpTurnEvent,
} from '../../../shared/protocol.ts';

export type PvpVisualSide = 'player' | 'enemy';

export type PvpChoreographyBeat =
  | {
      type: 'switch';
      visualSide: PvpVisualSide;
      petIndex: number;
      text: string;
    }
  | {
      type: 'attack';
      attackerSide: PvpVisualSide;
      defenderSide: PvpVisualSide;
      skill: SkillDef;
      damage: number;
      healAmount: number;
      isCrit: boolean;
      effectivenessTag: 'strong' | 'weak' | 'immune' | 'normal';
      effectivenessLabel: string;
      missed: boolean;
      statDeltaSummary?: string;
      statusApplied?: Exclude<StatusEffect, 'none'> | null;
      narration: string;
      impactNarration?: string;
    }
  | {
      type: 'faint';
      visualSide: PvpVisualSide;
      petIndex?: number;
      text: string;
    }
  | {
      type: 'status_tick';
      visualSide: PvpVisualSide;
      damage: number;
      heal: number;
      text: string;
    }
  | {
      type: 'notice';
      text: string;
    };

const PVP_STRUGGLE_SKILL: SkillDef = {
  id: '__struggle__',
  name: '全力挣扎',
  type: '普',
  category: '物理',
  power: 45,
  accuracy: 999,
  pp: 1,
  recoil: 0.35,
  description: '招式次数耗尽时的背水一击。',
  vfx: 'impact',
};

const SKILL_BY_NAME: ReadonlyMap<string, SkillDef> = new Map(
  ALL_SKILLS.map((sk) => [sk.name, sk]),
);

export function toVisualSide(
  side: 'p1' | 'p2',
  yourSide: 'p1' | 'p2',
): PvpVisualSide {
  return side === yourSide ? 'player' : 'enemy';
}

export function resolvePvpSkill(skillId?: string, text?: string): SkillDef {
  if (skillId === '__struggle__') return PVP_STRUGGLE_SKILL;
  if (skillId) {
    try {
      return getSkill(skillId);
    } catch {
      // Fall through to name lookup
    }
  }
  if (text) {
    const m = text.match(/使出了「([^」]+)」/);
    if (m?.[1]) {
      if (m[1] === PVP_STRUGGLE_SKILL.name) return PVP_STRUGGLE_SKILL;
      const byName = SKILL_BY_NAME.get(m[1]);
      if (byName) return byName;
    }
  }
  return PVP_STRUGGLE_SKILL;
}

function resolveEffectivenessLabel(
  tag: 'strong' | 'weak' | 'immune' | 'normal',
  mult?: number,
): string {
  if (tag === 'immune') return '免疫 · 1伤';
  if (tag === 'strong') return (mult ?? 2) >= 4 ? '超级克制×4！' : '效果拔群！';
  if (tag === 'weak') return '效果微弱';
  return '';
}

function summarizeTextEffect(text: string): string {
  const cleaned = text.replace(/【[^】]+】/g, '').replace(/[！!。]/g, '').trim();
  return cleaned.length > 14 ? cleaned.slice(0, 14) : cleaned;
}

/**
 * Convert a PVP snapshot pet (either full self pet or redacted opponent pet) into a
 * `SpriteInstance` suitable for `mountBattleStage`, `syncFighter`, and `BattlePortrait`.
 */
export function pvpPetToVisualSprite(
  pet: PvpPetSnapshot | PvpSelfPetSnapshot,
): SpriteInstance {
  const base = createSpriteInstance(pet.speciesId, pet.level, {
    gender: pet.gender,
    crownTarget: pet.crownGrade,
    isShiny: isSpriteShiny(pet),
  });
  const isSelf = 'skills' in pet;
  return {
    ...base,
    uid: pet.uid,
    nickname: pet.nickname,
    displaySpeciesId: pet.displaySpeciesId,
    hp: pet.hp,
    crownGrade: pet.crownGrade,
    isShiny: isSpriteShiny(pet),
    ...(isSelf
      ? {
          nature: pet.nature,
          skillIds: pet.skills.map((s) => s.id),
          skillPps: Object.fromEntries(pet.skills.map((s) => [s.id, s.pp])),
        }
      : {}),
  };
}

/**
 * Translate a single resolved PVP turn's authoritative `PvpTurnEvent[]` into sequential
 * visual choreography beats for `PvpBattleV2`.
 */
export function planPvpTurnBeats(
  events: readonly PvpTurnEvent[],
  yourSide: 'p1' | 'p2',
): PvpChoreographyBeat[] {
  const beats: PvpChoreographyBeat[] = [];
  let i = 0;

  while (i < events.length) {
    const ev = events[i]!;
    const evVisual = toVisualSide(ev.side, yourSide);

    if (ev.kind === 'switch') {
      if (typeof ev.petIndex === 'number') {
        beats.push({
          type: 'switch',
          visualSide: evVisual,
          petIndex: ev.petIndex,
          text: ev.text,
        });
      } else {
        beats.push({ type: 'notice', text: ev.text });
      }
      i += 1;
      continue;
    }

    if (ev.kind === 'skill_use') {
      const attackerSide = evVisual;
      const defenderSide: PvpVisualSide = attackerSide === 'player' ? 'enemy' : 'player';
      const skill = resolvePvpSkill(ev.skillId, ev.text);

      let damage = 0;
      let hasPrimaryDamage = false;
      let healAmount = 0;
      let isCrit = false;
      let effectivenessTag: 'strong' | 'weak' | 'immune' | 'normal' = 'normal';
      let effectivenessMult: number | undefined;
      let missed = false;
      let statusApplied: Exclude<StatusEffect, 'none'> | null = null;
      const statNotes: string[] = [];
      let impactNarration: string | undefined;
      const trailingBeats: PvpChoreographyBeat[] = [];

      let j = i + 1;
      while (j < events.length) {
        const next = events[j]!;
        if (
          next.kind === 'skill_use' ||
          next.kind === 'switch' ||
          next.kind === 'faint' ||
          next.kind === 'status_check' ||
          next.kind === 'end_of_turn_status' ||
          next.kind === 'timeout_auto' ||
          next.kind === 'forfeit'
        ) {
          break;
        }
        const nextVisual = toVisualSide(next.side, yourSide);

        if (next.kind === 'miss') {
          missed = true;
          impactNarration = next.text;
          j += 1;
          break;
        }

        if (next.kind === 'damage') {
          const amt = Math.max(0, Math.round(next.damage ?? 0));
          if (!hasPrimaryDamage && nextVisual === defenderSide) {
            hasPrimaryDamage = true;
            damage = amt;
            isCrit = Boolean(next.isCrit);
            effectivenessTag = next.effectivenessTag ?? 'normal';
            effectivenessMult = next.effectiveness;
            impactNarration = next.text;
          } else {
            // Recoil or secondary self-hit damage: schedule right after the main strike
            trailingBeats.push({
              type: 'status_tick',
              visualSide: nextVisual,
              damage: amt,
              heal: 0,
              text: next.text,
            });
          }
          j += 1;
          continue;
        }

        if (next.kind === 'heal') {
          const amt = Math.max(0, Math.round(next.heal ?? 0));
          if (nextVisual === attackerSide) {
            healAmount += amt;
            if (!impactNarration) impactNarration = next.text;
          } else {
            trailingBeats.push({
              type: 'status_tick',
              visualSide: nextVisual,
              damage: 0,
              heal: amt,
              text: next.text,
            });
          }
          j += 1;
          continue;
        }

        if (next.kind === 'status_apply' && next.status && next.status !== 'none') {
          statusApplied = next.status;
          statNotes.push(summarizeTextEffect(next.text));
          if (!impactNarration) impactNarration = next.text;
          j += 1;
          continue;
        }

        if (
          next.kind === 'stage_change' ||
          next.kind === 'shield_apply' ||
          next.kind === 'weather_change' ||
          next.kind === 'status_clear'
        ) {
          statNotes.push(summarizeTextEffect(next.text));
          if (!impactNarration) impactNarration = next.text;
          j += 1;
          continue;
        }

        break;
      }

      const cueSkill: SkillDef = missed
        ? { ...skill, category: '变化' }
        : skill;

      beats.push({
        type: 'attack',
        attackerSide,
        defenderSide,
        skill: cueSkill,
        damage: missed ? 0 : damage,
        healAmount: missed ? 0 : healAmount,
        isCrit: missed ? false : isCrit,
        effectivenessTag: missed ? 'normal' : effectivenessTag,
        effectivenessLabel: missed
          ? '未命中！'
          : resolveEffectivenessLabel(effectivenessTag, effectivenessMult),
        missed,
        statDeltaSummary: missed
          ? '未命中！'
          : statNotes.length > 0
            ? statNotes[0]
            : undefined,
        statusApplied: missed ? null : statusApplied,
        narration: ev.text,
        impactNarration,
      });

      if (trailingBeats.length > 0) {
        beats.push(...trailingBeats);
      }

      i = j;
      continue;
    }

    if (ev.kind === 'faint') {
      beats.push({
        type: 'faint',
        visualSide: evVisual,
        petIndex: ev.petIndex,
        text: ev.text,
      });
      i += 1;
      continue;
    }

    if (ev.kind === 'end_of_turn_status' || ev.kind === 'status_check') {
      const dmg = Math.max(0, Math.round(ev.damage ?? 0));
      const heal = Math.max(0, Math.round(ev.heal ?? 0));
      if (dmg > 0 || heal > 0) {
        beats.push({
          type: 'status_tick',
          visualSide: evVisual,
          damage: dmg,
          heal,
          text: ev.text,
        });
      } else {
        beats.push({ type: 'notice', text: ev.text });
      }
      i += 1;
      continue;
    }

    if (ev.kind === 'damage' || ev.kind === 'heal') {
      const dmg = ev.kind === 'damage' ? Math.max(0, Math.round(ev.damage ?? 0)) : 0;
      const heal = ev.kind === 'heal' ? Math.max(0, Math.round(ev.heal ?? 0)) : 0;
      beats.push({
        type: 'status_tick',
        visualSide: evVisual,
        damage: dmg,
        heal,
        text: ev.text,
      });
      i += 1;
      continue;
    }

    beats.push({ type: 'notice', text: ev.text });
    i += 1;
  }

  return beats;
}

/** Immutably apply an incremental HP delta on the staged display snapshot at exact impact frame. */
export function applyVisualHpDelta(
  snap: PvpBattleSnapshot,
  visualSide: PvpVisualSide,
  deltaHp: number,
): PvpBattleSnapshot {
  if (deltaHp === 0) return snap;
  const targetKey: 'p1' | 'p2' =
    visualSide === 'player' ? snap.yourSide : snap.yourSide === 'p1' ? 'p2' : 'p1';
  const player = snap[targetKey];
  const idx = player.active.activeIndex;
  const nextParty = player.party.map((pet, pIdx) => {
    if (pIdx !== idx) return pet;
    const nextHp = Math.max(0, Math.min(pet.maxHp, pet.hp + deltaHp));
    return { ...pet, hp: nextHp, fainted: nextHp <= 0 };
  });
  const nextYourParty =
    visualSide === 'player'
      ? snap.yourParty.map((pet, pIdx) => {
          if (pIdx !== idx) return pet;
          const nextHp = Math.max(0, Math.min(pet.maxHp, pet.hp + deltaHp));
          return { ...pet, hp: nextHp, fainted: nextHp <= 0 };
        })
      : snap.yourParty;

  return {
    ...snap,
    [targetKey]: { ...player, party: nextParty },
    yourParty: nextYourParty,
  };
}

/** Immutably switch the active fighter on the staged display snapshot during a switch beat. */
export function applyVisualSwitch(
  snap: PvpBattleSnapshot,
  visualSide: PvpVisualSide,
  petIndex: number,
  authoritativeAfter: PvpBattleSnapshot,
): PvpBattleSnapshot {
  const targetKey: 'p1' | 'p2' =
    visualSide === 'player' ? snap.yourSide : snap.yourSide === 'p1' ? 'p2' : 'p1';
  const player = snap[targetKey];
  const afterPlayer = authoritativeAfter[targetKey];
  if (petIndex < 0 || petIndex >= player.party.length) return snap;
  return {
    ...snap,
    [targetKey]: {
      ...player,
      active: {
        ...afterPlayer.active,
        activeIndex: petIndex,
      },
    },
  };
}

/** Immutably mark the active fighter fainted on the staged display snapshot during a faint beat. */
export function applyVisualFaint(
  snap: PvpBattleSnapshot,
  visualSide: PvpVisualSide,
): PvpBattleSnapshot {
  const targetKey: 'p1' | 'p2' =
    visualSide === 'player' ? snap.yourSide : snap.yourSide === 'p1' ? 'p2' : 'p1';
  const player = snap[targetKey];
  const idx = player.active.activeIndex;
  const nextParty = player.party.map((pet, pIdx) =>
    pIdx === idx ? { ...pet, hp: 0, fainted: true } : pet,
  );
  const nextYourParty =
    visualSide === 'player'
      ? snap.yourParty.map((pet, pIdx) =>
          pIdx === idx ? { ...pet, hp: 0, fainted: true } : pet,
        )
      : snap.yourParty;

  return {
    ...snap,
    [targetKey]: { ...player, party: nextParty },
    yourParty: nextYourParty,
  };
}
