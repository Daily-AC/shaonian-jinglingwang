import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NewTrainerDraft } from '../v2/onboarding/CharSelectV2.tsx';
import { lazyEntry, readPortrait, rememberPortrait } from './entryV2.ts';
import type { StatKey, Stats } from '../data/types.ts';
import {
  type StarterId,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import { SERVERS } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import { assetUrl, getNextAssetFallback, recordAssetLoadFailure } from '../utils/assetUrl.ts';
import { QuwanLoadingStage } from './AssetLoadingScreen.tsx';
import '../styles/flash-2013-onboarding.css';
export { LoginScreen, type LoginScreenProps } from './LoginScreen.tsx';
export { SplashScreen, type SplashScreenProps } from './splash/SplashScreenPsd.tsx';

// ==================== 共享常量与小组件 ====================

const LOADING_TIPS: readonly string[] = [
  '小贴士：电系技能攻击地面系精灵只会造成 1 点伤害哦！',
  '小贴士：在 15 号公路泡温泉可以获得满满经验！',
  '小贴士：初始伙伴会一直陪着你，不能放回仓库哦！',
  '小贴士：扇贝镇全镇只有一辆粉红色小轿车。',
  '小贴士：脚底闪着彩虹光环的是稀有异色精灵，千万别放过！',
  '小贴士：周六日前往生态区，遇到异色精灵的概率更高哦！',
  '小贴士：同速度精灵对战时，会左右交替先手出招！',
];

const DELTA_LABELS: ReadonlyArray<{ key: StatKey; label: string }> = [
  { key: 'hp', label: '体力' },
  { key: 'atk', label: '攻击' },
  { key: 'def', label: '防御' },
  { key: 'spatk', label: '特攻' },
  { key: 'spdef', label: '特防' },
  { key: 'spd', label: '速度' },
];

const SparkleStar: React.FC<{ size: number; color?: string; style?: React.CSSProperties }> = ({
  size,
  color = '#FFF5A6',
  style,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={style}>
    <polygon
      points="10,1 12.4,7.6 19,10 12.4,12.4 10,19 7.6,12.4 1,10 7.6,7.6"
      fill={color}
      stroke="#1B0904"
      strokeWidth="1.2"
    />
  </svg>
);

const SafeSpriteThumb: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  alt: string;
  size: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({ speciesId, isShiny = false, alt, size, className, style }) => {
  const [fallback, setFallback] = useState(false);
  useEffect(() => setFallback(false), [speciesId, isShiny]);
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !fallback));
  const filter = getSpriteShinyFilter(speciesId, isShiny, fallback);

  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      className={className}
      onError={() => {
        if (isShiny && !fallback) setFallback(true);
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        ...style,
        filter: [filter, style?.filter].filter(Boolean).join(' ') || undefined,
      }}
    />
  );
};

// ==================== 3. MegaEvoCinema ====================

export interface MegaEvoCinemaProps {
  fromSpeciesId: string;
  toSpeciesId: string;
  spriteName: string;
  statDelta: Partial<Stats>;
  isShiny?: boolean;
  muted: boolean;
  onClose: () => void;
}

export const MegaEvoCinema: React.FC<MegaEvoCinemaProps> = ({
  fromSpeciesId,
  toSpeciesId,
  spriteName,
  statDelta,
  isShiny = false,
  muted,
  onClose,
}) => {
  const [phase, setPhase] = useState<'charge' | 'reveal'>('charge');
  const [videoSrc, setVideoSrc] = useState(() => assetUrl('./assets/video/mega_evo.mp4'));
  const [videoFailed, setVideoFailed] = useState(false);

  const fromSpec = getSpecies(fromSpeciesId);
  const toSpec = getSpecies(toSpeciesId);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPhase('reveal');
      audio.playSfx('evolve');
    }, 1150);
    return () => window.clearTimeout(t);
  }, []);

  const deltaItems = useMemo(
    () =>
      DELTA_LABELS.map((d) => ({ label: d.label, val: statDelta[d.key] ?? 0 })).filter(
        (d) => d.val > 0,
      ),
    [statDelta],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="超进化晶核觉醒"
      onClick={() => {
        if (phase === 'charge') setPhase('reveal');
      }}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 'var(--z-cinema, 78)',
        background: '#160904',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '26px 28px 26px',
      }}
    >
      <img
        src={assetUrl('./assets/maps/mega_evo_poster.jpg')}
        alt="超进化光芒"
        draggable={false}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
      {!videoFailed && (
        <video
          src={videoSrc}
          poster={assetUrl('./assets/maps/mega_evo_poster.jpg')}
          autoPlay
          loop
          muted={muted}
          playsInline
          preload="auto"
          onError={() => {
            recordAssetLoadFailure(videoSrc);
            const nextFb = getNextAssetFallback(videoSrc);
            if (nextFb && nextFb !== videoSrc) {
              setVideoSrc(nextFb);
            } else {
              setVideoFailed(true);
            }
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* 顶部宣言横幅 */}
      <div
        style={{
          position: 'relative',
          zIndex: 3,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <div
          className="flash-title-crown"
          style={{ fontSize: 22, padding: '6px 34px', minHeight: 42 }}
        >
          超进化 · 晶核觉醒！
        </div>
        <div
          className="stroke-text"
          style={{ fontSize: 15, fontWeight: 900, color: '#FFF6B8' }}
        >
          {phase === 'charge'
            ? `${spriteName}（${fromSpec.name}）正在共鸣晶核能量……`
            : `${fromSpec.name} 成功觉醒为【${toSpec.name}】！`}
        </div>
      </div>

      {/* 中央金色法阵与精灵蜕变 */}
      <div
        style={{
          position: 'relative',
          zIndex: 3,
          width: 280,
          height: 280,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            width: 260,
            height: 260,
            borderRadius: '50%',
            border: '5px solid #FFE85E',
            boxShadow:
              '0 0 0 4px #1B0904, 0 0 36px rgba(255, 224, 90, 0.9), inset 0 0 36px rgba(255, 210, 76, 0.55)',
            background:
              'radial-gradient(circle, rgba(255, 248, 200, 0.42) 0%, rgba(244, 140, 20, 0.22) 55%, transparent 75%)',
            animation: 'pulseRing 1.1s ease-in-out infinite',
          }}
        />
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            width: 212,
            height: 212,
            borderRadius: '50%',
            border: '2.5px solid rgba(255, 248, 196, 0.85)',
            boxShadow: 'inset 0 0 14px rgba(255, 248, 196, 0.45)',
          }}
        />
        <SparkleStar size={26} style={{ position: 'absolute', top: 14, left: 26, animation: 'gentleFloat 1.1s ease-in-out infinite' }} />
        <SparkleStar size={22} color="#7CE3FF" style={{ position: 'absolute', top: 28, right: 20, animation: 'gentleFloat 1.4s ease-in-out infinite' }} />
        <SparkleStar size={24} style={{ position: 'absolute', bottom: 24, left: 32, animation: 'gentleFloat 1.2s ease-in-out infinite' }} />

        <SafeSpriteThumb
          speciesId={phase === 'charge' ? fromSpeciesId : toSpeciesId}
          isShiny={isShiny}
          alt={phase === 'charge' ? fromSpec.name : toSpec.name}
          size={phase === 'charge' ? 186 : 232}
          className={phase === 'reveal' ? 'sprite-idle' : undefined}
          style={{
            position: 'relative',
            zIndex: 2,
            filter:
              phase === 'charge'
                ? 'brightness(1.75) drop-shadow(0 0 18px #FFE85E)'
                : 'drop-shadow(0 8px 16px rgba(27, 9, 4, 0.72))',
            transition: 'transform 280ms ease, filter 280ms ease',
          }}
        />
      </div>

      {/* 底部属性增幅与确认按钮 */}
      <div
        style={{
          position: 'relative',
          zIndex: 3,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
        }}
      >
        {phase === 'reveal' && deltaItems.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            {deltaItems.map((d) => (
              <span
                key={d.label}
                className="tabular"
                style={{
                  padding: '4px 12px',
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#2B0F02',
                  background: 'linear-gradient(180deg, #FFF5A6 0%, #F5B122 100%)',
                  border: '2.5px solid #1B0904',
                  borderRadius: 999,
                  boxShadow: '0 2px 0 #1B0904',
                }}
              >
                {d.label} +{d.val}
              </span>
            ))}
          </div>
        )}

        <button
          type="button"
          className="flash-btn-primary"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          style={{ padding: '10px 34px', fontSize: 16 }}
        >
          继续冒险
        </button>
      </div>
    </div>
  );
};

// ==================== 4. LoginScreen (已拆分至 src/components/LoginScreen.tsx) ====================

// ==================== 5. ServerSelectScreen ====================

export interface ServerSelectScreenProps {
  selectedServer: string;
  onConfirm: (serverName: string) => void;
  onBack: () => void;
}

const ServerSelectV2 = lazyEntry(
  () => import('../v2/onboarding/ServerSelectV2.tsx'), m => m.ServerSelectV2, '正在读取服务器',
);

export const ServerSelectScreen: React.FC<ServerSelectScreenProps> = ({
  selectedServer, onConfirm, onBack,
}) => {
  const [portrait] = useState(readPortrait);
  useEffect(() => rememberPortrait(), []);
  const server = SERVERS.find(s =>
    selectedServer === s.code || selectedServer === s.name || selectedServer.startsWith(s.code + ' '),
  ) ?? SERVERS[0];

  return (
    <div className="j92-shell srv-gh-stage" style={{ border: 0 }}>
      <ServerSelectV2
        rowClassName="j92-srv-row"
        quickLabel="快速进入"
        aria-label="进入服务器"
        initialServerCode={server.code}
        trainerName={portrait?.trainerName}
        playerGender={portrait?.playerGender}
        onSelectAndEnter={(srv) => onConfirm(srv.code + ' ' + srv.name)}
        onBackToCharSelect={onBack}
      />
    </div>
  );
};

export interface LoadingBarOverlayProps {
  /** 受控进度 0~100；省略时自动在 ~900ms 内平滑滑行至 100% */
  progress?: number;
  message?: string;
  durationMs?: number;
  onComplete?: () => void;
}

export const LoadingBarOverlay: React.FC<LoadingBarOverlayProps> = ({
  progress,
  message = '正在前往趣丸岛...',
  durationMs = 900,
  onComplete,
}) => {
  const [autoPct, setAutoPct] = useState(0);
  const doneRef = useRef(false);

  useEffect(() => {
    if (typeof progress === 'number') return;
    doneRef.current = false;
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const ratio = Math.min(1, (now - start) / Math.max(200, durationMs));
      const eased = 1 - Math.pow(1 - ratio, 2.2);
      setAutoPct(eased * 100);
      if (ratio < 1) {
        raf = window.requestAnimationFrame(tick);
      } else if (!doneRef.current) {
        doneRef.current = true;
        onComplete?.();
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [progress, durationMs, onComplete]);

  const pct = Math.max(0, Math.min(100, typeof progress === 'number' ? progress : autoPct));

  return (
    <QuwanLoadingStage
      title={message}
      badgeLabel="趣丸岛冒险启程"
      percent={pct}
      tips={LOADING_TIPS}
      zIndex={86}
    />
  );
};

// ==================== 7. StarterSelectScreen (Step A 登记表 + Step B 三选一) ====================

export interface StarterSelectScreenProps {
  serverName: string;
  quwanId: string;
  initialStep?: 'register' | 'starter';
  submitting?: boolean;
  onConfirm: (payload: { name: string; gender: 'M' | 'F'; starterId: StarterId }) => void;
  onBack: () => void;
}

const TrainerRegistration = lazyEntry(
  () => import('../v2/onboarding/CharSelectV2.tsx'), m => m.TrainerRegistration, '正在打开登记册',
);
const StarterSelectV2 = lazyEntry(
  () => import('../v2/ceremony/StarterSelectV2.tsx'), m => m.StarterSelectV2, '正在迎接初始伙伴',
);

export const StarterSelectScreen: React.FC<StarterSelectScreenProps> = ({
  serverName, initialStep = 'register', submitting = false, onConfirm, onBack,
}) => {
  const [step, setStep] = useState(initialStep);
  const [draft, setDraft] = useState<NewTrainerDraft>({
    playerName: initialStep === 'starter' ? '星火少年' : '', gender: 'M',
  });
  const [starter, setStarter] = useState<StarterId>('huoxintu');

  if (step === 'register') {
    return (
      <TrainerRegistration
        draft={draft}
        onBack={onBack}
        onRegister={(trainer) => {
          setDraft(trainer);
          setStep('starter');
        }}
      />
    );
  }

  return (
    <StarterSelectV2
      trainerName={draft.playerName}
      serverName={serverName}
      initialStarter={starter}
      submitting={submitting}
      onBackToPrologue={(id) => {
        setStarter(id);
        setStep('register');
      }}
      onConfirmStarter={(starterId) => {
        onConfirm({ name: draft.playerName, gender: draft.gender, starterId });
      }}
    />
  );
};
