import type { AuthUser, SaveSlotsTuple } from '../../shared/protocol.ts';
import type { SaveSlot } from '../data/types.ts';
import { calcStats, getDisplaySpeciesId } from '../engine/core.ts';
import { createDemoMemorySave } from '../engine/save.ts';
import { COSTUMES_BY_ID } from '../data/world.ts';

/**
 * Localhost-only Review Studio sandbox helpers.
 * Strictly inert on production origins and when VITE_PROD_LOCKDOWN=1.
 */
export function isLocalReviewHost(): boolean {
  if (import.meta.env.VITE_PROD_LOCKDOWN === '1') return false;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === 'localhost';
}

export function readReviewNodeParam(): string | null {
  if (!isLocalReviewHost()) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('reviewNode');
    return raw ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function createReviewDemoAuthUser(): AuthUser {
  return {
    id: 999901,
    quwanId: '33377160',
    username: 'review_knight',
    displayName: '龙脉之骑士',
  };
}

export function createReviewDemoSave(): SaveSlot {
  const demo = createDemoMemorySave(1);
  demo.flags = {
    ...demo.flags,
    tutorialStep: 7,
    xiaowuWarmupDone: true,
    skipGuides: true,
  };
  // Keep 2nd party pet partially injured so Heal Machine / Party Items show realistic HP bars
  const second = demo.party[1];
  if (second) {
    const maxHp = calcStats(second, COSTUMES_BY_ID[demo.equippedCostumeId]?.bonus).hp;
    second.hp = Math.max(1, Math.round(maxHp * 0.48));
  }
  return demo;
}

export function createReviewDemoSlots(demo: SaveSlot): SaveSlotsTuple {
  const partyPreview = demo.party.slice(0, 6).map((pet) => ({
    uid: pet.uid,
    speciesId: pet.speciesId,
    displaySpeciesId: getDisplaySpeciesId(pet),
    nickname: pet.nickname,
    level: pet.level,
    isShiny: pet.isShiny,
  }));

  const secondarySave = createDemoMemorySave(0);
  secondarySave.playerName = '青叶芽芽';
  secondarySave.gender = 'F';
  secondarySave.serverName = '0001 源深镇';
  secondarySave.mapId = 'home';
  secondarySave.starterId = 'youyalu';
  secondarySave.pearls = 18600;

  return [
    {
      slotIndex: 0,
      version: secondarySave.version,
      playerName: secondarySave.playerName,
      serverName: secondarySave.serverName,
      mapId: secondarySave.mapId,
      starterId: secondarySave.starterId,
      pearls: secondarySave.pearls,
      badgeCount: 1,
      updatedAt: secondarySave.updatedAt,
      gender: 'F',
      equippedCostumeId: 'cute_duck',
      followUid: secondarySave.party[3]?.uid,
      partyPreview: secondarySave.party.slice(0, 3).map((pet) => ({
        uid: pet.uid,
        speciesId: pet.speciesId,
        displaySpeciesId: getDisplaySpeciesId(pet),
        nickname: pet.nickname,
        level: Math.min(24, pet.level),
        isShiny: pet.isShiny,
      })),
    },
    {
      slotIndex: 1,
      version: demo.version,
      playerName: demo.playerName,
      serverName: demo.serverName,
      mapId: demo.mapId,
      starterId: demo.starterId,
      pearls: demo.pearls,
      badgeCount: demo.badges.length,
      updatedAt: demo.updatedAt,
      gender: demo.gender,
      equippedCostumeId: demo.equippedCostumeId,
      followUid: demo.followUid,
      partyPreview,
    },
    null,
  ];
}
