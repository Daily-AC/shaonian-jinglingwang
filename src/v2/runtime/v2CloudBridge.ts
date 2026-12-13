/**
 * Clean-Room V2 Cloud-Authoritative Save & Live Battle Bridge (`v2CloudBridge.ts`).
 *
 * Strictly obeys ADR-002 (`docs/adr/2026-12-09-cloud-authoritative-save-architecture.md`):
 *   - ZERO `localStorage` full-save caching
 *   - All authenticated reads/creates/saves/deletes go through `src/engine/api.ts` + `SaveSyncManager`
 *   - Real Overworld <-> BattleV2 preset builder & battle result settlement
 */

import type { StarterId } from '../../data/sprites.ts';
import type { MapId, SaveSlot, SpriteInstance } from '../../data/types.ts';
import { ITEMS, MAPS } from '../../data/world.ts';
import {
  createServerSaveSlot,
  fetchMe,
  fetchSaves,
  fetchSaveSlot,
} from '../../engine/api.ts';
import {
  createSpriteInstance,
  MAX_PARTY_SIZE,
} from '../../engine/core.ts';
import { createFreshSave, ensureV3State, getRealTodayKey } from '../../engine/save.ts';
import type { SaveSyncManager } from '../../engine/saveSync.ts';
import type { AuthMeResponse, SaveSlotsTuple } from '../../../shared/protocol.ts';
import {
  mapDomainTerrainToV2,
  type V2BattleBagSlot,
  type V2BattleCompleteResult,
  type V2BattlePreset,
} from '../battle/battleTypes.ts';
import type { WildOverworldEncounter } from '../overworld/overworldStage.ts';
import { getV2CostumeBonus, type V2SaveState } from './v2SaveKernel.ts';

function cloneParty(list: readonly SpriteInstance[]): SpriteInstance[] {
  return list.map((p) => ({
    ...p,
    ivs: { ...p.ivs },
    evs: { ...p.evs },
    skillIds: [...p.skillIds],
    skillPps: { ...p.skillPps },
    charms: [...p.charms],
  }));
}

export function getV2BillBlessingStages(save: V2SaveState): number {
  const todayKey = getRealTodayKey();
  if (!save.v3.billBlessingDay || save.v3.billBlessingDay !== todayKey) return 0;
  const vipLv = save.v3.honorVip?.level ?? 0;
  if (vipLv >= 2) return 3;
  if (vipLv >= 1) return 2;
  return 1;
}

export async function probeV2CloudSession(): Promise<AuthMeResponse | null> {
  try {
    return await fetchMe();
  } catch {
    return null;
  }
}

export async function refreshV2CloudSlots(syncMgr: SaveSyncManager): Promise<SaveSlotsTuple> {
  const res = await fetchSaves();
  syncMgr.seedSlotVersions(res.slots);
  return res.slots;
}

export async function loadV2CloudSlot(
  slotIndex: 0 | 1 | 2,
  syncMgr: SaveSyncManager,
): Promise<V2SaveState> {
  const res = await fetchSaveSlot(slotIndex);
  const hydrated = ensureV3State(res.save);
  syncMgr.setEnabled(true);
  syncMgr.setSlotVersion(slotIndex, res.version);
  syncMgr.markLoadedClean(hydrated);
  return hydrated;
}

export async function createV2CloudStarterSlot(opts: {
  slotIndex: 0 | 1 | 2;
  playerName: string;
  gender: 'M' | 'F';
  serverName: string;
  starterId: StarterId;
  authenticated: boolean;
  syncMgr: SaveSyncManager;
}): Promise<V2SaveState> {
  if (opts.authenticated) {
    const res = await createServerSaveSlot(opts.slotIndex, {
      playerName: opts.playerName,
      gender: opts.gender,
      serverName: opts.serverName,
      starterId: opts.starterId,
    });
    const hydrated = ensureV3State(res.save);
    opts.syncMgr.setEnabled(true);
    opts.syncMgr.setSlotVersion(opts.slotIndex, res.version);
    opts.syncMgr.markLoadedClean(hydrated);
    return hydrated;
  }

  const localFresh = ensureV3State(
    createFreshSave(
      opts.slotIndex,
      opts.playerName,
      opts.gender,
      opts.serverName,
      opts.starterId,
    ),
  );
  return localFresh;
}

function buildV2BagFromSave(items: Record<string, number>, canCatch: boolean): V2BattleBagSlot[] {
  const orderedBallIds = ['ball_normal', 'ball_great', 'ball_ultra', 'ball_master'];
  const orderedSupportIds = [
    'potion_small',
    'potion_mid',
    'potion_large',
    'potion_full',
    'pp_elixir',
    'status_cure',
  ];
  const slots: V2BattleBagSlot[] = [];
  if (canCatch) {
    for (const id of orderedBallIds) {
      const count = Math.max(0, Math.floor(items[id] ?? 0));
      if (count > 0 && ITEMS[id]) slots.push({ itemId: id, count });
    }
  }
  for (const id of orderedSupportIds) {
    const count = Math.max(0, Math.floor(items[id] ?? 0));
    if (count > 0 && ITEMS[id]) slots.push({ itemId: id, count });
  }
  return slots;
}

export function buildLiveWildBattlePreset(
  save: V2SaveState,
  mapId: MapId,
  enc: WildOverworldEncounter,
): V2BattlePreset {
  const mapDef = MAPS[mapId];
  const costumeBonus = getV2CostumeBonus(save);
  const billBlessingStages = getV2BillBlessingStages(save);
  const enemy = createSpriteInstance(enc.speciesId, enc.level, {
    crownTarget: enc.isShiny ? 5 : undefined,
    caughtMap: mapDef?.name ?? mapId,
  });

  return {
    id: `v2_wild_${mapId}_${enc.speciesId}_${enc.level}`,
    label: `野外遭遇 · ${enc.name}`,
    title: `${mapDef?.name ?? '野外'} · 遭遇【${enc.name}】`,
    subtitle: `Lv.${enc.level}${enc.isShiny ? ' · 五品异色' : ''}`,
    mode: 'wild',
    battleKind: 'wild',
    terrain: mapDomainTerrainToV2(mapDef?.terrain),
    bgImage: mapDef?.bgImage ?? './assets/maps/map_route11.jpg',
    weather: mapDef?.weather ?? 'clear',
    opponentTrainerName: null,
    canCatch: true,
    forbidItems: false,
    forbidRun: false,
    turnTimerSec: null,
    costumeBonus,
    billBlessingStages,
    buildPlayerParty: () => cloneParty(save.party),
    buildEnemyParty: () => [enemy],
    initialBag: buildV2BagFromSave(save.items, true),
  };
}

// A battle may put conscious partners first, but only the roster screen can
// change the party order. Reject stale, partial and duplicate results as a unit.
export function alignPartyUpdate(
  original: readonly SpriteInstance[],
  updated: readonly SpriteInstance[],
): SpriteInstance[] | null {
  if (!original.length || updated.length !== original.length) return null;
  const byUid = new Map(updated.map((pet) => [pet.uid, pet]));
  const ordered: SpriteInstance[] = [];
  for (const pet of original) {
    const next = byUid.get(pet.uid);
    if (!next || next.speciesId !== pet.speciesId) return null;
    byUid.delete(pet.uid);
    ordered.push(next);
  }
  return ordered;
}

export function applyV2BattleResultToSave(
  prev: V2SaveState,
  result: V2BattleCompleteResult,
  opts: { isStoryBattle: boolean; isOverrideTeam: boolean },
): {
  nextSave: V2SaveState;
  caughtToStorage: boolean;
} | null {
  // Borrowed teams never replace a player's party, even after a loss or escape.
  const borrowed = opts.isStoryBattle || opts.isOverrideTeam;
  const party = borrowed ? prev.party : alignPartyUpdate(prev.party, result.updatedParty);
  if (!party) return null;
  const nextItems: Record<string, number> = { ...prev.items };
  for (const [id, used] of Object.entries(result.consumedItems)) {
    if (borrowed && (!opts.isStoryBattle || ITEMS[id]?.category !== 'ball')) continue;
    if (used > (nextItems[id] ?? 0)) return null;
    if (used > 0) nextItems[id] -= used;
  }
  for (const drop of result.earnedItems) {
    if (drop.count > 0) {
      nextItems[drop.itemId] = (nextItems[drop.itemId] ?? 0) + drop.count;
    }
  }

  const nextParty = cloneParty(party);
  const nextStorage = cloneParty(prev.storage);
  const nextSeen = [...prev.seenSpecies];
  const nextCaught = [...prev.caughtSpecies];
  let caughtToStorage = false;

  if (result.outcome === 'caught') {
    const ball = result.caughtBallId;
    if (!ball || ITEMS[ball]?.category !== 'ball' || !(result.consumedItems[ball] > 0)) return null;
    if (borrowed && !opts.isStoryBattle) return null;
    const caught = result.caughtSprite;
    if (!caught || [...party, ...prev.storage].some((p) => p.uid === caught.uid)) return null;
    if (!nextSeen.includes(caught.speciesId)) nextSeen.push(caught.speciesId);
    if (!nextCaught.includes(caught.speciesId)) nextCaught.push(caught.speciesId);
    if (nextParty.length < MAX_PARTY_SIZE) {
      nextParty.push(...cloneParty([caught]));
    } else {
      nextStorage.push(...cloneParty([caught]));
      caughtToStorage = true;
    }
  }

  const won = result.outcome === 'win' || result.outcome === 'caught';
  const evGain = won ? (opts.isStoryBattle ? 30 : 20) : 0;

  const nextStats = {
    ...prev.stats,
    battlesWon: prev.stats.battlesWon + (won ? 1 : 0),
    wildCaught: prev.stats.wildCaught + (result.outcome === 'caught' ? 1 : 0),
  };

  const nextSave: SaveSlot = {
    ...prev,
    pearls: prev.pearls + result.earnedPearls,
    stamps: prev.stamps + result.earnedStamps,
    reputation: prev.reputation + (won ? 15 : 0),
    party: nextParty,
    storage: nextStorage,
    items: nextItems,
    seenSpecies: nextSeen,
    caughtSpecies: nextCaught,
    stats: nextStats,
    v3: {
      ...prev.v3,
      evPool: prev.v3.evPool + evGain,
    },
    updatedAt: new Date().toISOString(),
  };

  return {
    nextSave: ensureV3State(nextSave),
    caughtToStorage,
  };
}
