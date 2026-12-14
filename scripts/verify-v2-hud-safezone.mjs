#!/usr/bin/env node
/**
 * Automated V2 Overworld HUD Safe-Zone Collision Gate.
 *
 * Scans ALL 15 maps in `src/data/world.ts` combined with `src/v2/overworld/mapLayoutSafeOffsets.ts`
 * at BOTH 16:9 (1280×720, insetX=0) and MacBook 16:10 (1440×900, insetX=64) full-bleed viewports
 * to block any NPC (including 2-line head nameplate), portal, hotspot, or easter egg from being
 * occluded by the 4 corner HUD clusters.
 */

import { MAPS } from '../src/data/world.ts';
import {
  getNpcLogicOffset,
  getNpcSafeScale,
  getPortalLogicOffset,
  getSpotLogicOffset,
  INDOOR_COMPACT_HUD_MAPS,
} from '../src/v2/overworld/mapLayoutSafeOffsets.ts';

const STAGE_W = 1280;
const STAGE_H = 720;
const LOGIC_W = 960;
const LOGIC_H = 560;
const NPC_BASE_H = 152;
const LABEL_HEADROOM_PX = 48;

const VIEWPORTS = [
  { label: '16:9 (1280x720)', insetX: 0 },
  { label: '16:10 (1440x900)', insetX: 64 },
];

function getHudForbiddenZones(mapId, insetX) {
  const compactQuest = INDOOR_COMPACT_HUD_MAPS.has(mapId);
  const zones = [
    // Compact brushed-gold Trainer Identity Bar (262×92 at top:10, left:14+insetX)
    { name: 'TOP_LEFT_AVATAR', x0: 14 + insetX, x1: 276 + insetX, y0: 10, y1: 102 },
    // Quest guide horizontal pill (or compact Story Scroll icon inside indoor halls)
    compactQuest
      ? { name: 'TOP_LEFT_SCROLL', x0: 20 + insetX, x1: 64 + insetX, y0: 104, y1: 148 }
      : { name: 'TOP_LEFT_QUEST', x0: 20 + insetX, x1: 316 + insetX, y0: 104, y1: 148 },
    // Top-Right 2-icon progressive disclosure triggers (`活动` + `菜单`)
    { name: 'TOP_RIGHT_TRIGGERS', x0: STAGE_W - 140 - insetX, x1: STAGE_W - 18 - insetX, y0: 14, y1: 86 },
    // Bottom-Left Chat & Emote bar
    { name: 'BOT_LEFT_CHAT', x0: 18 + insetX, x1: 304 + insetX, y0: 662, y1: 712 },
    // Bottom-Right fixed 6-slot dock rail
    { name: 'BOT_RIGHT_DOCK', x0: STAGE_W - 582 - insetX, x1: STAGE_W - 18 - insetX, y0: 614, y1: 712 },
  ];
  return zones;
}

function overlaps(ax0, ax1, ay0, ay1, b) {
  return ax0 < b.x1 && ax1 > b.x0 && ay0 < b.y1 && ay1 > b.y0;
}

const violations = [];
let checkedEntities = 0;

for (const map of Object.values(MAPS)) {
  const npcH = NPC_BASE_H * getNpcSafeScale(map.id);

  for (const vp of VIEWPORTS) {
    const zones = getHudForbiddenZones(map.id, vp.insetX);

    for (const npc of map.npcs) {
      const off = getNpcLogicOffset(map.id, npc.id);
      const sx = ((npc.x + off.dx) / LOGIC_W) * STAGE_W;
      const sy = ((npc.y + off.dy) / LOGIC_H) * STAGE_H;
      checkedEntities += 1;
      for (const z of zones) {
        if (overlaps(sx - 26, sx + 26, sy - npcH - LABEL_HEADROOM_PX, sy, z)) {
          violations.push(
            `[${vp.label}] map="${map.id}" NPC "${npc.name}" (${Math.round(sx)}, ${Math.round(sy - npcH - LABEL_HEADROOM_PX)}..${Math.round(sy)}) overlaps ${z.name} (${z.x0}..${z.x1}, ${z.y0}..${z.y1})`,
          );
        }
      }
    }

    for (const portal of map.portals) {
      const off = getPortalLogicOffset(map.id, portal.targetMap);
      const sx = ((portal.x + off.dx) / LOGIC_W) * STAGE_W;
      const sy = ((portal.y + off.dy) / LOGIC_H) * STAGE_H;
      checkedEntities += 1;
      for (const z of zones) {
        if (overlaps(sx - 28, sx + 28, sy - 44, sy + 16, z)) {
          violations.push(
            `[${vp.label}] map="${map.id}" Portal "${portal.label}" (${Math.round(sx)}, ${Math.round(sy)}) overlaps ${z.name}`,
          );
        }
      }
    }

    for (const hs of map.hotspots ?? []) {
      const off = getSpotLogicOffset(map.id, hs.id);
      const sx = ((hs.x + off.dx) / LOGIC_W) * STAGE_W;
      const sy = ((hs.y + off.dy) / LOGIC_H) * STAGE_H;
      checkedEntities += 1;
      for (const z of zones) {
        if (overlaps(sx - 24, sx + 24, sy - 54, sy + 4, z)) {
          violations.push(
            `[${vp.label}] map="${map.id}" Hotspot "${hs.label}" (${Math.round(sx)}, ${Math.round(sy)}) overlaps ${z.name}`,
          );
        }
      }
    }

    for (const egg of map.easterEggs ?? []) {
      const off = getSpotLogicOffset(map.id, egg.id);
      const sx = ((egg.x + egg.w * 0.5 + off.dx) / LOGIC_W) * STAGE_W;
      const sy = ((egg.y + egg.h * 0.5 + off.dy) / LOGIC_H) * STAGE_H;
      checkedEntities += 1;
      for (const z of zones) {
        if (overlaps(sx - 24, sx + 24, sy - 54, sy + 4, z)) {
          violations.push(
            `[${vp.label}] map="${map.id}" EasterEgg "${egg.label}" (${Math.round(sx)}, ${Math.round(sy)}) overlaps ${z.name}`,
          );
        }
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`V2 HUD SAFE-ZONE GATE FAILED (${violations.length} overlap(s)):`);
  for (const v of violations) console.error(`  ✗ ${v}`);
  process.exit(1);
}

console.log(
  `V2 HUD static coordinate check: ${Object.keys(MAPS).length} maps × ${VIEWPORTS.length} viewports (${checkedEntities} entity checks), 0 predicted intersections with the modeled zones. No rendered frames inspected.`,
);
