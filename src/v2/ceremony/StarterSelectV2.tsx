/**
 * Clean-Room V2 2.4 Sunlit Glass Conservatory 3-Starter Ceremony (`starter_select`).
 *
 * Honors the original 2013 starter selection & 4-stage evolution lineage skeleton
 * (`火芯兔→火尾兔→火爆兔→炎晶兔`, `波波熊→波纳熊→烈波王→水晶熊`, `幼芽鹿→嫩叶鹿→花冠鹿→草晶兽`)
 * with high-vitality sunlit open-air composition and minimal copy density:
 *   - Full-bleed sunlit glass conservatory (`starter_pedestal_bg.b1d5409d.jpg`)
 *   - Sweeping upper feathered-wing Evolution Scroll (`sunny_evo_scroll.png`) featuring
 *     bespoke elemental crest medallion + single shonen tagline + clickable 4-stage
 *     evolution preview medallions that transform the starter LIVE on its marble dais
 *   - 3 starters optically grounded via `spriteAnchors.json` on their exact pre-painted
 *     Fire (299, 519), Water (641, 521), Grass (981, 519) marble pedestals
 *   - PixiJS v8 elemental aura + rotating golden pact seal + celebratory Partner Pact burst
 *   - Seamless continuous `'splash'` piano BGM carried directly from `PrologueV2`
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSpecies, getSpriteAssetPath, type StarterId } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  SunnyBackButton,
  SunnyMuteButton,
  SunnyOrbButton,
  SunnyPillBadge,
} from '../onboarding/OnboardingChrome.tsx';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import {
  mountStarterCeremonyPixi,
  STARTER_PEDESTAL_ANCHORS,
  type StarterCeremonyPixiController,
} from './starterCeremonyPixi.ts';
import { attachEntryEffects } from '../onboarding/entryEffects.ts';
import { FreePlayCornerBadge } from '../kit/AntiScalpNotice.tsx';
import './CeremonyV2.css';

export interface StarterSelectV2Props {
  trainerName?: string;
  initialStarter?: StarterId;
  serverName: string;
  submitting: boolean;
  onConfirmStarter: (starterId: StarterId) => void;
  onBackToPrologue: (id: StarterId) => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

interface EvoStageEntry {
  readonly speciesId: string;
  readonly stageTag: string;
  readonly isMega?: boolean;
}

const EVOLUTION_STAGES = [0, 1, 2, 3] as const;
type StageIndex = (typeof EVOLUTION_STAGES)[number];

interface StarterLineMeta {
  readonly id: StarterId;
  readonly typeLabel: string;
  readonly motto: string;
  readonly mood: string;
  readonly crestPath: string;
  readonly toneClass: 'fire' | 'water' | 'grass';
  readonly evoLine: readonly [EvoStageEntry, EvoStageEntry, EvoStageEntry, EvoStageEntry];
}

const STARTER_LINES: readonly StarterLineMeta[] = [
  {
    id: 'huoxintu',
    typeLabel: '火系 · 热血',
    motto: '高攻热血 · 一往无前',
    mood: '尾巴冒着小火星，朝你元气地挥了挥爪子！',
    crestPath: './assets/v2/ceremony/crest_fire.png',
    toneClass: 'fire',
    evoLine: [
      { speciesId: 'huoxintu', stageTag: '初始' },
      { speciesId: 'huoweitu', stageTag: 'Lv.16' },
      { speciesId: 'huobaotu', stageTag: 'Lv.32' },
      { speciesId: 'yanjingtu', stageTag: '超进化', isMega: true },
    ],
  },
  {
    id: 'boboxiong',
    typeLabel: '水系 · 沉稳',
    motto: '沉稳耐打 · 后发制人',
    mood: '抱着圆滚滚的小肚子，温柔地向你鞠了一躬！',
    crestPath: './assets/v2/ceremony/crest_water.png',
    toneClass: 'water',
    evoLine: [
      { speciesId: 'boboxiong', stageTag: '初始' },
      { speciesId: 'bonaxiong', stageTag: 'Lv.16' },
      { speciesId: 'liebowang', stageTag: 'Lv.32' },
      { speciesId: 'shuijingxiong', stageTag: '超进化', isMega: true },
    ],
  },
  {
    id: 'youyalu',
    typeLabel: '草系 · 灵动',
    motto: '速度最快 · 灵动续航',
    mood: '头顶嫩叶轻轻晃动，好奇地歪头看着你！',
    crestPath: './assets/v2/ceremony/crest_grass.png',
    toneClass: 'grass',
    evoLine: [
      { speciesId: 'youyalu', stageTag: '初始' },
      { speciesId: 'nenyelu', stageTag: 'Lv.16' },
      { speciesId: 'huaguanlu', stageTag: 'Lv.32' },
      { speciesId: 'caojingshou', stageTag: '超进化', isMega: true },
    ],
  },
] as const;

const STARTER_BY_ID: Readonly<Record<StarterId, StarterLineMeta>> = {
  huoxintu: STARTER_LINES[0],
  boboxiong: STARTER_LINES[1],
  youyalu: STARTER_LINES[2],
};

interface PedestalStarterSpriteProps {
  speciesId: string;
  groundX: number;
  groundY: number;
  visibleHeight: number;
  selected: boolean;
  celebrating: boolean;
}

const PedestalStarterSprite: React.FC<PedestalStarterSpriteProps> = ({
  speciesId,
  groundX,
  groundY,
  visibleHeight,
  selected,
  celebrating,
}) => {
  const spritePath = getSpriteAssetPath(speciesId);
  const placement = useMemo(
    () => resolveSpritePlacement(spritePath, groundX, groundY, visibleHeight, false),
    [spritePath, groundX, groundY, visibleHeight],
  );

  return (
    <>
      <span
        className={`v2-cer-pedestal-shadow${selected ? ' v2-cer-pedestal-shadow--hot' : ''}`}
        aria-hidden="true"
        style={{
          left: groundX - placement.shadowRx,
          top: groundY - placement.shadowRy * 0.65,
          width: placement.shadowRx * 2,
          height: placement.shadowRy * 1.35,
        }}
      />
      <img
        src={assetUrl(spritePath)}
        alt=""
        aria-hidden="true"
        className={`v2-cer-starter-sprite${selected ? ' v2-cer-starter-sprite--selected' : ''}${celebrating ? ' v2-cer-starter-sprite--pact' : ''}`}
        style={{
          animationIterationCount: 1,
          animationDuration: celebrating ? '0.65s' : '0.7s',
          left: placement.topLeftX,
          top: placement.topLeftY,
          width: placement.drawWidth,
          height: placement.drawHeight,
        }}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />
    </>
  );
};

export const StarterSelectV2: React.FC<StarterSelectV2Props> = ({
  trainerName,
  serverName,
  submitting,
  initialStarter = 'huoxintu',
  onConfirmStarter,
  onBackToPrologue,
  onStageReady,
}) => {
  const [selectedId, setSelectedId] = useState<StarterId>(initialStarter);
  const [previewStageIdx, setPreviewStageIdx] = useState<StageIndex>(0);
  const [celebrating, setCelebrating] = useState(false);
  const confirming = submitting || celebrating;
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());

  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const latestStarter = useRef(selectedId);
  latestStarter.current = selectedId;
  const pixiCtrlRef = useRef<StarterCeremonyPixiController | null>(null);
  const confirmLockRef = useRef(false);

  useEffect(() => subscribeV2Quality(setQuality), []);

  // Seamless continuous BGM carried from PrologueV2 (idempotent — zero cut or restart!)
  useEffect(() => {
    try {
      audio.playBgm('splash', 0.45);
    } catch {
      // Ignore autoplay restriction
    }
  }, []);

  useV2EscapeHatch('v2-starter-back', true, () => {
    if (!confirming && !confirmLockRef.current) onBackToPrologue(selectedId);
  }, 44);

  // Mount PixiJS elemental aura & pact celebration layer
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;
    return attachEntryEffects(host, mountStarterCeremonyPixi({
      host, initialStarter: selectedId, quality: getV2QualityState(),
    }), (ctrl) => {
      pixiCtrlRef.current = ctrl;
      if (selectedId !== latestStarter.current) ctrl?.setActiveStarter(latestStarter.current);
    }, onStageReady);
  }, []);

  useEffect(() => {
    pixiCtrlRef.current?.setQuality(quality);
  }, [quality]);

  const activeLine = STARTER_BY_ID[selectedId];
  const baseSpecies = getSpecies(selectedId);
  const activeEvoEntry = activeLine.evoLine[previewStageIdx];
  const previewSpecies = getSpecies(activeEvoEntry.speciesId);

  const handleSelectStarter = useCallback(
    (id: StarterId) => {
      if (submitting || confirmLockRef.current) return;
      try {
        audio.playSfx('click');
      } catch {
        // ignore
      }
      if (id !== selectedId) {
        setSelectedId(id);
        setPreviewStageIdx(0);
        pixiCtrlRef.current?.setActiveStarter(id);
      } else if (previewStageIdx !== 0) {
        setPreviewStageIdx(0);
        pixiCtrlRef.current?.pulseEvoSwitch(id);
      }
    },
    [selectedId, previewStageIdx, submitting],
  );

  const handlePreviewEvo = useCallback(
    (stageIdx: StageIndex) => {
      if (submitting || confirmLockRef.current) return;
      try {
        audio.playSfx('click');
      } catch {
        // ignore
      }
      setPreviewStageIdx(stageIdx);
      pixiCtrlRef.current?.pulseEvoSwitch(selectedId);
    },
    [selectedId, submitting],
  );

  const handleConfirmPact = useCallback(async () => {
    if (submitting || confirmLockRef.current) return;
    confirmLockRef.current = true;
    setCelebrating(true);
    setPreviewStageIdx(0);

    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }

    try {
      const ctrl = pixiCtrlRef.current;
      await ctrl?.playPactCelebration(selectedId);
      // App holds the second lock until the server accepts the save or reports failure.
      if (pixiHostRef.current?.isConnected) onConfirmStarter(selectedId);
    } finally {
      confirmLockRef.current = false;
      setCelebrating(false);
    }
  }, [selectedId, onConfirmStarter, submitting]);

  return (
    <div
      className={`v2-cer-root v2-cer-starter${quality.reducedMotionActive ? ' v2-cer-reduced' : ''}`}
      data-v2-screen="starter_select"
      data-selected-starter={selectedId}
      data-preview-stage={previewStageIdx}
      role="region"
      aria-label="挑选初始伙伴"
    >
      {/* Full-Bleed Sunlit Glass Conservatory Backdrop with Pre-Painted Fire/Water/Grass Pedestals */}
      <img
        src={assetUrl('./assets/ui/v2_2013/starter_pedestal_bg.b1d5409d.jpg')}
        alt=""
        className="v2-cer-conservatory-bg"
        aria-hidden="true"
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />

      {/* PixiJS Elemental Pedestal Auras, Rotating Pact Seal & Celebration Burst */}
      <div ref={pixiHostRef} className="v2-cer-pixi-host" aria-hidden="true" />

      {/* Top Floating Sky Header */}
      <header className="v2-cer-starter-header">
        <div className="v2-cer-header-side v2-cer-header-side--left">
          <SunnyBackButton
            label="返回登记"
            disabled={confirming}
            onClick={() => {
              if (submitting || confirmLockRef.current) return;
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              onBackToPrologue(selectedId);
            }}
            dataTestId="v2-starter-back"
          />
        </div>

        <div className="v2-cer-sky-heading-wrap">
          <span className="v2-cer-sky-star" aria-hidden="true">✦</span>
          <h1 className="v2-cer-sky-title">挑选初始伙伴</h1>
          <span className="v2-cer-sky-star" aria-hidden="true">✦</span>
        </div>

        <div className="v2-cer-header-side v2-cer-header-side--right">
          <SunnyPillBadge className="v2-ob-pact-name">{trainerName} · {serverName}</SunnyPillBadge>
          <SunnyMuteButton dataTestId="v2-starter-mute-toggle" />
        </div>
      </header>

      {/* Upper Glass-Arch Winged Evolution Showcase Scroll (Zero Dense Stat Tables!) */}
      <section className="v2-cer-evo-banner" aria-label="主宠进化谱系预览">
        <img
          src={assetUrl('./assets/v2/ceremony/sunny_evo_scroll.png')}
          alt=""
          className="v2-cer-evo-banner-bg"
          aria-hidden="true"
        />
        <div className="v2-cer-evo-banner-inner">
          {/* Left: Elemental Crest + Name + 1-Line Shonen Motto */}
          <div className="v2-cer-evo-identity">
            <img
              src={assetUrl(activeLine.crestPath)}
              alt=""
              className="v2-cer-evo-crest"
              aria-hidden="true"
            />
            <div className="v2-cer-evo-copy">
              <div className="v2-cer-evo-name-row">
                <strong className={`v2-cer-evo-name v2-cer-tone--${activeLine.toneClass}`}>
                  {baseSpecies.name}
                </strong>
                <span className={`v2-cer-evo-type v2-cer-tone--${activeLine.toneClass}`}>
                  {activeLine.typeLabel}
                </span>
              </div>
              <span className="v2-cer-evo-motto">{activeLine.motto}</span>
            </div>
          </div>

          {/* Right: Clickable 4-Stage Evolution Chain Medallions */}
          <div className="v2-cer-evo-chain" role="tablist" aria-label="进化形态预览">
            {EVOLUTION_STAGES.map((idx) => {
              const stage = activeLine.evoLine[idx];
              const stageSpec = getSpecies(stage.speciesId);
              const isStageActive = previewStageIdx === idx;
              return (
                <React.Fragment key={stage.speciesId}>
                  {idx > 0 && (
                    <span className="v2-cer-evo-arrow" aria-hidden="true">▸</span>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isStageActive}
                    className={`v2-cer-evo-node${isStageActive ? ' v2-cer-evo-node--active' : ''}${stage.isMega ? ' v2-cer-evo-node--mega' : ''}`}
                    data-testid={`v2-starter-evo-${idx}`}
                    onClick={() => handlePreviewEvo(idx)}
                  >
                    <span className="v2-cer-evo-ring">
                      <img
                        src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                        alt=""
                        className="v2-cer-evo-ring-bg"
                        aria-hidden="true"
                      />
                      <img
                        src={assetUrl(getSpriteAssetPath(stage.speciesId))}
                        alt=""
                        className="v2-cer-evo-sprite"
                        aria-hidden="true"
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </span>
                    <span className="v2-cer-evo-stage-name">{stageSpec.name}</span>
                    <span className="v2-cer-evo-stage-tag">{stage.stageTag}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3 Optically Grounded Starters on Pre-Painted Conservatory Marble Pedestals */}
      <div className="v2-cer-pedestal-layer" role="radiogroup" aria-label="三大初始精灵">
        {STARTER_LINES.map((line) => {
          const isSelected = line.id === selectedId;
          const anchor = STARTER_PEDESTAL_ANCHORS[line.id];
          const shownSpeciesId = isSelected ? activeEvoEntry.speciesId : line.id;
          const shownHeight = isSelected
            ? previewStageIdx >= 2
              ? 206
              : previewStageIdx === 1
                ? 192
                : 184
            : 162;
          const baseName = getSpecies(line.id).name;

          return (
            <button
              key={line.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`选择 ${baseName}（${line.typeLabel}）`}
              className={`v2-cer-pedestal-hit${isSelected ? ' v2-cer-pedestal-hit--selected' : ''}`}
              style={{ left: anchor.x - 134, top: anchor.y - 230 }}
              data-testid={`v2-starter-pick-${line.id}`}
              onClick={() => handleSelectStarter(line.id)}
              onDoubleClick={() => {
                if (isSelected) void handleConfirmPact();
              }}
            >
              <PedestalStarterSprite
                speciesId={shownSpeciesId}
                groundX={134}
                groundY={230}
                visibleHeight={shownHeight}
                selected={isSelected}
                celebrating={confirming && isSelected}
              />

              {/* Compact Sunlit Nameplate Scroll seated cleanly on lower marble pedestal skirt */}
              <span className="v2-cer-pedestal-ribbon">
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                  alt=""
                  className="v2-cer-pedestal-ribbon-bg"
                  aria-hidden="true"
                />
                <span className="v2-cer-pedestal-ribbon-text">
                  <span className={`v2-cer-pedestal-name v2-cer-tone--${line.toneClass}`}>
                    {baseName}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom Partner Pact Dock (Mood Whisper 3-Slice Pill + Circular Golden Sun Orb) */}
      <footer className="v2-cer-pact-dock">
        <div className="v2-cer-mood-pill">
          <div className="v2-cer-pill-art" aria-hidden="true">
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-cer-pill-cap" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-cer-pill-mid" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-cer-pill-cap" />
          </div>
          <p className="v2-cer-mood-text" data-testid="v2-starter-mood">
            {confirming
              ? `正在和${baseSpecies.name}结伴，请稍候…`
              : previewStageIdx > 0
                ? `进化形态预览：${previewSpecies.name}（${activeEvoEntry.stageTag}）· 初始将以 ${baseSpecies.name} 启程`
                : `「${activeLine.mood}」`}
          </p>
        </div>

        <div className="v2-cer-pact-orb-wrap">
          <SunnyOrbButton
            label={confirming ? '结伴' : '确定'}
            aria-label={confirming ? '正在结伴' : `确定选择${baseSpecies.name}`}
            subLabel={baseSpecies.name}
            size="pact"
            disabled={confirming}
            onClick={() => void handleConfirmPact()}
            dataTestId="v2-starter-confirm"
          />
        </div>
      </footer>

      <FreePlayCornerBadge placement="starter" testId="free-play-badge-starter" />
    </div>
  );
};

export default StarterSelectV2;
