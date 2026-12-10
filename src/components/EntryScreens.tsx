import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChannelStatsResponse, ServerChannelStat } from '../../shared/protocol.ts';
import type { StatKey, Stats } from '../data/types.ts';
import {
  STARTER_IDS,
  type StarterId,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import { TYPE_META } from '../data/typeChart.ts';
import { SERVERS } from '../data/world.ts';
import { fetchChannelStats } from '../engine/api.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl, getNextAssetFallback, recordAssetLoadFailure } from '../utils/assetUrl.ts';
import { GhibliFrame, UiIcon } from './FlashChrome.tsx';
import { SpriteBallIcon, StarTierBadge } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import { J92PokeOrb } from '../ui/j92/index.tsx';
import '../styles/server-select-ghibli.css';
export { LoginScreen, type LoginScreenProps } from './LoginScreen.tsx';
export { SplashScreen, type SplashScreenProps } from './splash/SplashScreenPsd.tsx';

// ==================== 共享常量与小组件 ====================

const PROLOGUE_LINES: readonly string[] = [
  '50 年前，人们以一种神秘的果子为原型发明了精灵球，开启了精灵的时代。',
  '人们和精灵相亲相爱，共同生活在这座阳光灿烂的趣丸岛上。',
  '每一年，年满 10 岁的少年都会踏上旅程，向着「王者之战」的冠军进发！',
];

const PROLOGUE_ACT_MS = 4300;

const LOADING_TIPS: readonly string[] = [
  '小贴士：电系技能攻击地面系精灵只会造成 1 点伤害哦！',
  '小贴士：在 15 号公路泡温泉可以获得满满经验！',
  '小贴士：初始伙伴会一直陪着你，不能放回仓库哦！',
  '小贴士：扇贝镇全镇只有一辆粉红色小轿车。',
  '小贴士：脚底闪着彩虹光环的是稀有异色精灵，千万别放过！',
  '小贴士：周六日前往生态区，遇到异色精灵的概率更高哦！',
  '小贴士：同速度精灵对战时，会左右交替先手出招！',
];

const RANDOM_TRAINER_NAMES: readonly string[] = [
  '星火少年',
  '风铃小鹿',
  '碧海阿哲',
  '云朵小羽',
  '晴空小乐',
  '暖阳团子',
  '极光小辰',
  '甜橙芽芽',
];

const STARTER_COPY: Record<
  StarterId,
  { role: string; mood: string; accent: string; bgTop: string; bgBot: string }
> = {
  youyalu: {
    role: '速度最快 · 灵动续航',
    mood: '头顶嫩叶轻轻晃动，好奇地歪头看着你！',
    accent: '#4CD948',
    bgTop: '#315C28',
    bgBot: '#1B3516',
  },
  huoxintu: {
    role: '高攻热血 · 一往无前',
    mood: '尾巴冒着小火星，朝你元气地挥了挥爪子！',
    accent: '#FF7E36',
    bgTop: '#6A2715',
    bgBot: '#381209',
  },
  boboxiong: {
    role: '沉稳耐打 · 后发制人',
    mood: '抱着圆滚滚的小肚子，温柔地向你鞠了一躬！',
    accent: '#48B8FF',
    bgTop: '#1D476E',
    bgBot: '#0F2740',
  },
};

const DELTA_LABELS: ReadonlyArray<{ key: StatKey; label: string }> = [
  { key: 'hp', label: '体力' },
  { key: 'atk', label: '攻击' },
  { key: 'def', label: '防御' },
  { key: 'spatk', label: '特攻' },
  { key: 'spdef', label: '特防' },
  { key: 'spd', label: '速度' },
];

const YellowStar: React.FC<{ filled: boolean; size?: number }> = ({ filled, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="9,1.3 11.4,6.2 16.8,7 12.9,10.8 13.8,16.2 9,13.6 4.2,16.2 5.1,10.8 1.2,7 6.6,6.2"
      fill={filled ? '#FFE14D' : '#3C1D13'}
      stroke="#1B0904"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);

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

const DiceIcon: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
    <rect x="2.5" y="2.5" width="17" height="17" rx="3.5" fill="#FFFDF4" stroke="#1B0904" strokeWidth="2.2" />
    <circle cx="7.2" cy="7.2" r="1.7" fill="#D43B15" />
    <circle cx="14.8" cy="7.2" r="1.7" fill="#1B0904" />
    <circle cx="11" cy="11" r="1.7" fill="#D43B15" />
    <circle cx="7.2" cy="14.8" r="1.7" fill="#1B0904" />
    <circle cx="14.8" cy="14.8" r="1.7" fill="#D43B15" />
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

// ==================== 2. PrologueCinema ====================

export interface PrologueCinemaProps {
  onFinish: () => void;
  muted: boolean;
}

export const PrologueCinema: React.FC<PrologueCinemaProps> = ({ onFinish, muted }) => {
  const [act, setAct] = useState(0);
  const [chars, setChars] = useState(0);
  const [videoSrc, setVideoSrc] = useState(() => assetUrl('./assets/video/prologue_earth.mp4'));
  const [videoFailed, setVideoFailed] = useState(false);
  const [forceMutedVideo, setForceMutedVideo] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishedRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const finishOnce = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinishRef.current();
  };

  const goToAct = (nextAct: number) => {
    setChars(0);
    setAct(nextAct);
  };

  const fullLine = PROLOGUE_LINES[act] ?? '';
  const isTyping = chars < fullLine.length;

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || videoFailed) return;
    try {
      const p = vid.play();
      if (p && typeof p.catch === 'function') {
        void p.catch(() => {
          if (!vid.muted) {
            vid.muted = true;
            setForceMutedVideo(true);
            try {
              const retry = vid.play();
              if (retry && typeof retry.catch === 'function') {
                void retry.catch(() => {});
              }
            } catch {
              // ignore autoplay restriction
            }
          }
        });
      }
    } catch {
      // ignore synchronous play() error on legacy WebViews
    }
  }, [videoSrc, videoFailed]);

  useEffect(() => {
    if (chars >= fullLine.length) return;
    const t = window.setTimeout(() => setChars((c) => Math.min(fullLine.length, c + 1)), 28);
    return () => window.clearTimeout(t);
  }, [chars, fullLine.length]);

  // 兜底自动推进计时器（即使无头环境或省电模式视频未自动播放也能流畅播完）
  useEffect(() => {
    if (isTyping) return;
    const t = window.setTimeout(() => {
      if (act + 1 < PROLOGUE_LINES.length) {
        goToAct(act + 1);
      } else {
        finishOnce();
      }
    }, PROLOGUE_ACT_MS - 1200);
    return () => window.clearTimeout(t);
  }, [act, isTyping]);

  const advance = () => {
    if (isTyping) {
      setChars(fullLine.length);
      return;
    }
    if (act + 1 < PROLOGUE_LINES.length) {
      audio.playSfx('dialogue');
      goToAct(act + 1);
    } else {
      finishOnce();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        advance();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finishOnce();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      onClick={advance}
      role="region"
      aria-label="开场动画"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 'var(--z-cinema, 78)',
        background: '#090D1C',
        cursor: 'pointer',
        overflow: 'hidden',
      }}
    >
      <img
        src={assetUrl('./assets/maps/prologue_earth.jpg')}
        alt="趣丸岛星空"
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        className="prologue-poster-drift"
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
          ref={videoRef}
          src={videoSrc}
          poster={assetUrl('./assets/maps/prologue_earth.jpg')}
          autoPlay
          loop
          muted={muted || forceMutedVideo}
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

      {/* 顶部微暗电影黑边 */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 54,
          background: 'linear-gradient(180deg, rgba(6, 8, 18, 0.78) 0%, transparent 100%)',
          pointerEvents: 'none',
        }}
      />

      {/* 底部暖羊皮纸开场旁白框 */}
      <div
        className="parchment-box"
        style={{
          position: 'absolute',
          left: 44,
          right: 44,
          bottom: 24,
          minHeight: 112,
          padding: '18px 26px 14px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -16,
            left: 22,
            padding: '2px 16px',
            background: 'linear-gradient(180deg, #FFE162 0%, #E88212 100%)',
            border: '2.5px solid #1B0904',
            borderRadius: 6,
            boxShadow: '0 2px 0 #1B0904',
            fontSize: 13,
            fontWeight: 900,
            color: '#FFFDF5',
            textShadow: '0 1px 0 #3B1002',
          }}
        >
          趣丸岛物语 · {act + 1} / {PROLOGUE_LINES.length}
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 17,
            fontWeight: 800,
            lineHeight: 1.6,
            color: '#2B1203',
            minHeight: 46,
          }}
        >
          {fullLine.slice(0, chars)}
        </p>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {PROLOGUE_LINES.map((_, i) => (
              <SpriteBallIcon key={i} size={18} variant={i <= act ? 'normal' : 'dim'} />
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#6A360D' }}>
              点击或按空格继续
            </span>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={(e) => {
                e.stopPropagation();
                finishOnce();
              }}
              style={{ padding: '4px 12px', fontSize: 13 }}
            >
              跳过动画 &gt;&gt;
            </button>
          </div>
        </div>
      </div>
    </div>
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

function getServerCongestion(onlineCount: number): {
  stars: 1 | 2 | 3 | 4 | 5;
  label: string;
} {
  if (onlineCount >= 31) return { stars: 5, label: '爆满' };
  if (onlineCount >= 16) return { stars: 4, label: '火爆' };
  if (onlineCount >= 6) return { stars: 3, label: '热闹' };
  if (onlineCount >= 1) return { stars: 2, label: '舒适' };
  return { stars: 1, label: '顺畅' };
}

export const ServerSelectScreen: React.FC<ServerSelectScreenProps> = ({
  selectedServer,
  onConfirm,
  onBack,
}) => {
  const initialFull = useMemo(() => {
    const found = SERVERS.find(
      (s) => selectedServer.includes(s.code) || selectedServer.includes(s.name),
    );
    const chosen = found ?? SERVERS[0];
    return `${chosen.code} ${chosen.name}`;
  }, [selectedServer]);

  const [picked, setPicked] = useState(initialFull);
  const [enteringCode, setEnteringCode] = useState<string | null>(null);
  const [jumpCode, setJumpCode] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [channelStats, setChannelStats] = useState<ChannelStatsResponse | null>(null);

  useEffect(() => {
    let alive = true;
    fetchChannelStats()
      .then((res) => {
        if (alive && res?.ok && Array.isArray(res.channels)) {
          setChannelStats(res);
        }
      })
      .catch(() => {
        // Offline / static preview fallback: keep clean default display without throwing
      });
    return () => {
      alive = false;
    };
  }, []);

  const statsByCode = useMemo(() => {
    const map = new Map<string, ServerChannelStat>();
    if (channelStats) {
      for (const ch of channelStats.channels) {
        map.set(ch.code, ch);
      }
    }
    return map;
  }, [channelStats]);

  const totalOnline = channelStats?.totalOnline ?? 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).value.trim().length > 0) {
        return;
      }
      e.preventDefault();
      audio.playSfx('click');
      onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const enterServerNow = (fullName: string, code?: string) => {
    setPicked(fullName);
    setJumpError(null);
    if (code) setEnteringCode(code);
    audio.playSfx('click');
    onConfirm(fullName);
  };

  const handleQuickJump = () => {
    const raw = jumpCode.trim();
    if (!raw) {
      enterServerNow(picked);
      return;
    }
    const isNumeric = /^\d+$/.test(raw);
    const parsed = isNumeric ? Number(raw) : NaN;
    const target =
      Number.isInteger(parsed) && parsed > 0
        ? SERVERS.find((s) => Number(s.code) === parsed)
        : undefined;
    if (target) {
      const full = `${target.code} ${target.name}`;
      enterServerNow(full, target.code);
    } else {
      audio.playSfx('errorBuzz');
      setJumpError(`没找到该服号，请输入 1~${SERVERS.length} 号服务器哦！`);
    }
  };

  return (
    <div className="j92-shell srv-gh-stage">
      {/* Sunlit Ghibli Harbor & Archipelago Backdrop */}
      <img
        src={assetUrl('./assets/maps/story_ch1_gymtour_ghibli.jpg')}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="srv-gh-bg-img"
      />
      <div className="srv-gh-bg-sunlight" aria-hidden="true" />
      <div className="srv-gh-bg-vignette" aria-hidden="true" />

      {/* Carved Wood Header Beam */}
      <header className="srv-gh-header">
        <div className="srv-gh-header-left">
          <button
            type="button"
            className="srv-gh-back-btn"
            onClick={() => {
              audio.playSfx('click');
              onBack();
            }}
          >
            <UiIcon name="goal" size={17} />
            <span>返回登录</span>
          </button>
          <span className="srv-gh-online-pill tabular">
            <span
              aria-hidden="true"
              className={`srv-gh-online-dot${totalOnline > 0 ? ' is-active' : ''}`}
            />
            全岛当前在线 {totalOnline} 位训练师
          </span>
        </div>

        <div className="srv-gh-crown">选择服务器</div>

        <div className="srv-gh-header-right">
          <span className="srv-gh-chevrons" aria-hidden="true">
            <svg width={26} height={20} viewBox="0 0 28 22">
              <polygon
                points="2,2 10,2 17,11 10,20 2,20 9,11"
                fill="#4ADE80"
                stroke="#103604"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
              <polygon
                points="12,2 20,2 27,11 20,20 12,20 19,11"
                fill="#A7F3D0"
                stroke="#103604"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <button
            type="button"
            className="srv-gh-quick-btn"
            onClick={() => enterServerNow('0001 源深镇', '0001')}
          >
            快速进入
          </button>
        </div>
      </header>

      {/* Sunlit Harbor Archipelago Parchment Ledger */}
      <main className="srv-gh-main">
        <section className="srv-gh-board" aria-label="趣丸岛服务器列表">
          <span className="srv-gh-rivet srv-gh-rivet--tl" aria-hidden="true" />
          <span className="srv-gh-rivet srv-gh-rivet--tr" aria-hidden="true" />
          <span className="srv-gh-rivet srv-gh-rivet--bl" aria-hidden="true" />
          <span className="srv-gh-rivet srv-gh-rivet--br" aria-hidden="true" />

          <div className="srv-gh-parchment">
            <div className="srv-gh-subbar">
              <div className="srv-gh-subbar-title">
                <span className="srv-gh-subbar-badge">趣丸群岛航线</span>
                <span>点选任意服务器，即刻乘风启程！</span>
              </div>
              <span className="srv-gh-subbar-tip">共 {SERVERS.length} 条阳光频道 · 自由互通畅玩</span>
            </div>

            {/* 2 Columns x 4 Rows Sunlit Harbor Server Cards (1-click direct entry) */}
            <div className="srv-gh-grid">
              {SERVERS.map((srv) => {
                const fullName = `${srv.code} ${srv.name}`;
                const isPicked = picked === fullName;
                const isEntering = enteringCode === srv.code;
                const liveStat = statsByCode.get(srv.code);
                const onlineCount = liveStat ? liveStat.onlineCount : 0;
                const friendOnlineCount = liveStat ? liveStat.friendOnlineCount : 0;
                const hasFriend = friendOnlineCount > 0 || srv.kind === 'friend';
                const congestion = getServerCongestion(onlineCount);
                const displayStars =
                  liveStat && onlineCount > 0 ? congestion.stars : srv.stars;
                const tagKind =
                  srv.tag === '经典一服'
                    ? 'classic'
                    : srv.tag === '推荐'
                      ? 'rec'
                      : srv.tag === '好友在线' || friendOnlineCount > 0
                        ? 'friend'
                        : null;
                const tagLabel =
                  friendOnlineCount > 0
                    ? `好友在线 (${friendOnlineCount})`
                    : srv.tag ?? null;

                return (
                  <button
                    key={srv.code}
                    type="button"
                    className={`j92-srv-row srv-gh-card${isPicked ? ' is-selected' : ''}${isEntering ? ' is-busy' : ''}`}
                    aria-pressed={isPicked}
                    onClick={() => enterServerNow(fullName, srv.code)}
                  >
                    <span className="srv-gh-orb-socket">
                      <J92PokeOrb size={38} variant={hasFriend ? 'friend' : 'normal'} />
                    </span>

                    <span className="srv-gh-card-body">
                      <span className="srv-gh-card-top">
                        <span className="srv-gh-code tabular">{srv.code}</span>
                        <span className="srv-gh-name">{srv.name}</span>
                        {tagLabel && tagKind && (
                          <span className={`srv-gh-tag srv-gh-tag--${tagKind} tabular`}>
                            {tagLabel}
                          </span>
                        )}
                      </span>

                      <span
                        className="srv-gh-card-meta"
                        title={`${congestion.label} · 当前 ${onlineCount} 人在线`}
                      >
                        <span
                          className="srv-gh-stars"
                          aria-label={`${displayStars}星热度，当前${onlineCount}人在线`}
                        >
                          {[0, 1, 2, 3, 4].map((i) => (
                            <YellowStar key={i} filled={i < displayStars} size={14} />
                          ))}
                        </span>

                        <span className="srv-gh-status-pill tabular">
                          <span
                            aria-hidden="true"
                            className={`srv-gh-status-dot${onlineCount === 0 ? ' srv-gh-status-dot--quiet' : ''}`}
                          />
                          {onlineCount > 0 ? `${onlineCount} 人在线` : congestion.label}
                        </span>
                      </span>
                    </span>

                    <span className="srv-gh-enter-chip" aria-hidden="true">
                      <span>进入</span>
                      <svg width="9" height="10" viewBox="0 0 9 10">
                        <polygon points="1,1 8,5 1,9" fill="currentColor" />
                      </svg>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Bottom Utility Dock: Last Picked / Page Indicator / Server Number Jump + GO! */}
            <div className="srv-gh-dock">
              <div style={{ minWidth: 0 }}>
                <span className="srv-gh-picked-chip tabular">
                  <J92PokeOrb size={17} variant="normal" />
                  <span>当前默认 · {picked}</span>
                </span>
              </div>

              <span className="srv-gh-page-pill tabular">1 / 1</span>

              <div className="srv-gh-jump-group">
                {jumpError && (
                  <div role="alert" className="srv-gh-jump-error">
                    {jumpError}
                  </div>
                )}
                <span className="srv-gh-jump-label">服号直达</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={4}
                  value={jumpCode}
                  onChange={(e) => {
                    setJumpCode(e.target.value);
                    if (jumpError) setJumpError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      handleQuickJump();
                    }
                  }}
                  placeholder="服号 1~8"
                  aria-label="输入服务器编号"
                  aria-invalid={Boolean(jumpError)}
                  className={`srv-gh-jump-input tabular${jumpError ? ' is-error' : ''}`}
                />
                <button
                  type="button"
                  className="srv-gh-go-btn"
                  onClick={handleQuickJump}
                  aria-label="进入服务器"
                >
                  GO!
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Carved Cedar Legend Footer */}
      <footer className="srv-gh-footer">
        <span className="srv-gh-legend-item">
          <J92PokeOrb size={22} variant="normal" />
          普通服务器
        </span>
        <span className="srv-gh-legend-item">
          <J92PokeOrb size={22} variant="friend" />
          好友所在服
        </span>
        <span className="srv-gh-legend-item">
          <YellowStar filled size={18} />
          当前在线人数
        </span>
      </footer>
    </div>
  );
};

// ==================== 6. LoadingBarOverlay (9 球连续水平裁剪遮罩) ====================

export interface LoadingBarOverlayProps {
  /** 受控进度 0~100；省略时自动在 ~900ms 内平滑滑行至 100% */
  progress?: number;
  message?: string;
  durationMs?: number;
  onComplete?: () => void;
}

const BALL_COUNT = 9;
const BALL_SIZE = 48;
const BALL_GAP = 10;

export const LoadingBarOverlay: React.FC<LoadingBarOverlayProps> = ({
  progress,
  message = '正在前往趣丸岛...',
  durationMs = 900,
  onComplete,
}) => {
  const [autoPct, setAutoPct] = useState(0);
  const doneRef = useRef(false);
  const tip = useMemo(
    () => LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)],
    [],
  );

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
  const rowWidth = BALL_COUNT * BALL_SIZE + (BALL_COUNT - 1) * BALL_GAP;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={message}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 'var(--z-loading, 86)',
        background:
          'radial-gradient(ellipse at 50% 44%, #3D1A0E 0%, #1F0A05 62%, #120502 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 18,
        padding: 24,
      }}
    >
      {/* 标题与百分比 */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <span
          className="stroke-text"
          style={{ fontSize: 16, fontWeight: 900, color: '#FFF6D8' }}
        >
          {message}
        </span>
        <span
          className="tabular stroke-text"
          style={{ fontSize: 22, fontWeight: 900, color: '#FFE45E' }}
        >
          {Math.round(pct)}%
        </span>
      </div>

      {/* 经典 9 枚红白金三角精灵球连续水平裁剪条 */}
      <div
        className="flash-panel"
        style={{
          padding: '12px 18px',
          borderRadius: 999,
          background: 'linear-gradient(180deg, #2D1109 0%, #180703 100%)',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: rowWidth,
            height: BALL_SIZE + 8,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {/* 底层：9 枚暗态精灵球 + 柔和金色外环 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: BALL_GAP }}>
            {Array.from({ length: BALL_COUNT }).map((_, i) => (
              <div
                key={`dim_${i}`}
                style={{
                  width: BALL_SIZE,
                  height: BALL_SIZE,
                  borderRadius: '50%',
                  boxShadow: '0 0 0 2px rgba(230, 147, 27, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <SpriteBallIcon size={BALL_SIZE} variant="dim" />
              </div>
            ))}
          </div>

          {/* 顶层：9 枚亮态红白金三角精灵球，通过 clipPath inset 连续平滑填充 */}
          <div
            data-progress={Math.round(pct)}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              gap: BALL_GAP,
              clipPath: `inset(0 ${100 - pct}% 0 0)`,
              pointerEvents: 'none',
            }}
          >
            {Array.from({ length: BALL_COUNT }).map((_, i) => (
              <div
                key={`lit_${i}`}
                style={{
                  width: BALL_SIZE,
                  height: BALL_SIZE,
                  borderRadius: '50%',
                  boxShadow: '0 0 10px rgba(255, 224, 90, 0.55)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <SpriteBallIcon size={BALL_SIZE} variant="normal" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 趣丸岛纯世界内小贴士 */}
      <div
        className="parchment-box"
        style={{
          padding: '8px 20px',
          fontSize: 13,
          fontWeight: 800,
          color: '#3A1905',
          maxWidth: 580,
          textAlign: 'center',
        }}
      >
        {tip}
      </div>
    </div>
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

export const StarterSelectScreen: React.FC<StarterSelectScreenProps> = ({
  serverName,
  quwanId,
  initialStep = 'register',
  submitting = false,
  onConfirm,
  onBack,
}) => {
  const [step, setStep] = useState<'register' | 'starter'>(initialStep);
  const [gender, setGender] = useState<'M' | 'F'>('M');
  const [name, setName] = useState<string>(RANDOM_TRAINER_NAMES[0]);
  const [stamped, setStamped] = useState(false);
  const [starterId, setStarterId] = useState<StarterId>('huoxintu');
  const [hoveredStarter, setHoveredStarter] = useState<StarterId | null>(null);
  const stampTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (stampTimerRef.current !== null) window.clearTimeout(stampTimerRef.current);
    };
  }, []);

  const rollRandomName = () => {
    audio.playSfx('click');
    const pool = RANDOM_TRAINER_NAMES.filter((n) => n !== name);
    const next = pool[Math.floor(Math.random() * pool.length)] ?? RANDOM_TRAINER_NAMES[0];
    setName(next);
  };

  const handleSignAndProceed = () => {
    if (stamped) return;
    const trimmed = name.trim() || RANDOM_TRAINER_NAMES[0];
    setName(trimmed);
    setStamped(true);
    audio.playSfx('badge');
    stampTimerRef.current = window.setTimeout(() => {
      setStamped(false);
      setStep('starter');
    }, 440);
  };

  const activeStarterSpec = getSpecies(starterId);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px 18px',
        overflow: 'hidden',
      }}
    >
      <img
        src={assetUrl('./assets/maps/map_home_ghibli.jpg')}
        alt="源深镇小屋"
        draggable={false}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(22, 9, 4, 0.44)',
        }}
      />

      {step === 'register' ? (
        /* ---------- Step A: 训练师登记表 ---------- */
        <GhibliFrame
          variant="wood_parchment"
          style={{
            position: 'relative',
            zIndex: 2,
            flex: '0 1 auto',
            width: 786,
            maxWidth: '100%',
            animation: 'ghibliSpringIn 210ms cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
        >
          <div className="ghibli-modal-head" style={{ padding: '6px 18px' }}>
            <div style={{ flex: '1 1 0' }}>
              <button
                type="button"
                className="ghibli-btn ghibli-btn--wood"
                onClick={onBack}
                style={{ padding: '5px 14px', fontSize: 13 }}
              >
                返回选服
              </button>
            </div>
            <div className="ghibli-modal-title">
              <UiIcon name="guide" size={24} />
              <span>训练师登记表</span>
            </div>
            <div style={{ flex: '1 1 0', display: 'flex', justifyContent: 'flex-end' }}>
              <span
                style={{
                  padding: '3px 10px',
                  fontSize: 12,
                  fontWeight: 900,
                  color: 'var(--gh-brass-hi)',
                  background: 'var(--gh-wood-deep)',
                  border: '2px solid var(--gh-brass-rim)',
                  borderRadius: 999,
                }}
              >
                {serverName}
              </span>
            </div>
          </div>

          <div style={{ padding: 16 }}>
            <div
              className="parchment-box"
              style={{
                position: 'relative',
                padding: '18px 24px',
                display: 'grid',
                gridTemplateColumns: '250px 1fr',
                gap: 24,
                alignItems: 'center',
              }}
            >
              {/* 左：男女训练师全身预览 + 切换胶囊 */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(138, 76, 18, 0.14)',
                  border: '2px solid #9F6318',
                }}
              >
                <div
                  style={{
                    position: 'relative',
                    width: 190,
                    height: 204,
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                  }}
                >
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      bottom: 4,
                      width: 112,
                      height: 20,
                      borderRadius: '50%',
                      background: 'rgba(43, 18, 3, 0.28)',
                    }}
                  />
                  <img
                    src={assetUrl(gender === 'F' ? './assets/npcs/hero_girl.png' : './assets/npcs/hero_boy.png')}
                    alt={gender === 'F' ? '女训练师' : '男训练师'}
                    draggable={false}
                    className="sprite-idle"
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      height: 196,
                      width: 190,
                      objectFit: 'contain',
                      objectPosition: 'center bottom',
                      filter: 'drop-shadow(0 4px 5px rgba(43, 18, 3, 0.35))',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                  <button
                    type="button"
                    className={gender === 'M' ? 'flash-btn-blue' : 'flash-btn-secondary'}
                    onClick={() => {
                      audio.playSfx('click');
                      setGender('M');
                    }}
                    style={{ flex: 1, padding: '6px 8px', fontSize: 13 }}
                  >
                    男训练师
                  </button>
                  <button
                    type="button"
                    className={gender === 'F' ? 'flash-btn-primary' : 'flash-btn-secondary'}
                    onClick={() => {
                      audio.playSfx('click');
                      setGender('F');
                    }}
                    style={{ flex: 1, padding: '6px 8px', fontSize: 13 }}
                  >
                    女训练师
                  </button>
                </div>

                <div style={{ fontSize: 12, fontWeight: 700, color: '#6B3A12', textAlign: 'center' }}>
                  商城可使用性别转化剂更改
                </div>
              </div>

              {/* 右：登记信息 + 昵称输入 + 随机骰子 + 签字盖章按钮 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    borderBottom: '2px solid #9F6318',
                    paddingBottom: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 19, fontWeight: 900, color: '#2B1203' }}>
                      趣丸岛新人训练师证书
                    </div>
                    <div className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#6B3A12', marginTop: 2 }}>
                      专属趣丸号：{quwanId}
                    </div>
                  </div>
                  <SpriteBallIcon size={40} />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label
                    htmlFor="trainer-nickname-input"
                    style={{ fontSize: 14, fontWeight: 900, color: '#2B1203' }}
                  >
                    训练师昵称（最多 10 字）
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      id="trainer-nickname-input"
                      type="text"
                      maxLength={10}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSignAndProceed();
                      }}
                      placeholder="给自己起个响亮的名字"
                      style={{
                        flex: 1,
                        height: 42,
                        padding: '0 14px',
                        borderRadius: 7,
                        background: '#FFFDF5',
                        border: '2.5px solid #1B0904',
                        boxShadow: 'inset 0 2px 4px rgba(80, 35, 6, 0.2)',
                        color: '#2B1203',
                        fontSize: 16,
                        fontWeight: 900,
                      }}
                    />
                    <button
                      type="button"
                      className="flash-btn-secondary"
                      onClick={rollRandomName}
                      title="随机取名"
                      aria-label="随机取名"
                      style={{ padding: '0 14px', fontSize: 13, flexShrink: 0 }}
                    >
                      <DiceIcon size={18} />
                      <span>随机</span>
                    </button>
                  </div>
                </div>

                <p
                  style={{
                    margin: 0,
                    fontSize: 14,
                    fontWeight: 700,
                    lineHeight: 1.6,
                    color: '#4F2709',
                    background: 'rgba(255, 250, 224, 0.65)',
                    padding: '10px 14px',
                    borderRadius: 7,
                    border: '1.5px solid #B97E28',
                  }}
                >
                  年满 10 岁的今天，我将在源深镇领走第一位精灵伙伴，与它并肩环游趣丸岛，向着「王者之战」的冠军前进！
                </p>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', marginTop: 4 }}>
                  <button
                    type="button"
                    className="flash-btn-primary"
                    onClick={handleSignAndProceed}
                    disabled={stamped}
                    style={{ padding: '12px 36px', fontSize: 18 }}
                  >
                    签字出发！
                  </button>
                </div>
              </div>

              {/* 红色圆形「趣丸岛新人训练师」盖章动效 */}
              {stamped && (
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    right: 42,
                    bottom: 24,
                    width: 132,
                    height: 132,
                    pointerEvents: 'none',
                    animation: 'stampSlam 380ms var(--ease-bounce) forwards',
                  }}
                >
                  <svg viewBox="0 0 136 136" width={132} height={132}>
                    <circle cx="68" cy="68" r="61" fill="rgba(212, 32, 24, 0.14)" stroke="#C61F18" strokeWidth="6" />
                    <circle cx="68" cy="68" r="51" fill="none" stroke="#C61F18" strokeWidth="2.5" strokeDasharray="5 3" />
                    <polygon points="68,26 73,37 85,38.5 76,47 78,59 68,53 58,59 60,47 51,38.5 63,37" fill="#C61F18" />
                    <text x="68" y="80" textAnchor="middle" fontSize="14" fontWeight="900" fill="#B81912">
                      趣丸岛
                    </text>
                    <text x="68" y="100" textAnchor="middle" fontSize="15" fontWeight="900" fill="#B81912">
                      新人训练师
                    </text>
                  </svg>
                </div>
              )}
            </div>
          </div>
        </GhibliFrame>
      ) : (
        /* ---------- Step B: 三选一主宠（严格控制高度 <= 490px，底部绝不裁切！） ---------- */
        <GhibliFrame
          variant="wood_parchment"
          style={{
            position: 'relative',
            zIndex: 2,
            flex: '0 1 auto',
            width: 896,
            maxWidth: '100%',
            animation: 'ghibliSpringIn 210ms cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
        >
          <div className="ghibli-modal-head" style={{ minHeight: 44, padding: '4px 16px' }}>
            <div style={{ flex: '1 1 0' }}>
              <button
                type="button"
                className="ghibli-btn ghibli-btn--wood"
                onClick={() => {
                  audio.playSfx('click');
                  setStep('register');
                }}
                style={{ padding: '4px 12px', fontSize: 13 }}
              >
                修改登记表
              </button>
            </div>
            <div className="ghibli-modal-title" style={{ fontSize: 17 }}>
              <UiIcon name="party" size={22} />
              <span>选择你的第一位伙伴</span>
            </div>
            <div style={{ flex: '1 1 0', display: 'flex', justifyContent: 'flex-end' }}>
              <span
                style={{
                  padding: '3px 10px',
                  fontSize: 12,
                  fontWeight: 900,
                  color: 'var(--gh-brass-hi)',
                  background: 'var(--gh-wood-deep)',
                  border: '2px solid var(--gh-brass-rim)',
                  borderRadius: 999,
                  whiteSpace: 'nowrap',
                }}
              >
                {name} · {gender === 'F' ? '女' : '男'}
              </span>
            </div>
          </div>

          {/* 3 张并排主宠卡片（固定高度 322px <= 330px） */}
          <div style={{ padding: '12px 16px 10px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 14,
              }}
            >
              {STARTER_IDS.map((sid) => {
                const spec = getSpecies(sid);
                const copy = STARTER_COPY[sid];
                const elMeta = TYPE_META[spec.types[0]];
                const isSelected = starterId === sid;
                const isHovered = hoveredStarter === sid;
                const dexText = `#${String(spec.dexId).padStart(3, '0')}`;

                const bars = [
                  { label: '体力', val: spec.baseStats.hp, color: '#5AE848' },
                  { label: '攻击', val: spec.baseStats.atk, color: '#FF9436' },
                  { label: '速度', val: spec.baseStats.spd, color: '#38D9F5' },
                ];

                return (
                  <button
                    key={sid}
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      setStarterId(sid);
                    }}
                    onMouseEnter={() => setHoveredStarter(sid)}
                    onMouseLeave={() => setHoveredStarter(null)}
                    aria-pressed={isSelected}
                    style={{
                      position: 'relative',
                      height: 322,
                      padding: '10px 12px',
                      borderRadius: 10,
                      textAlign: 'left',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      background: `linear-gradient(180deg, ${copy.bgTop} 0%, ${copy.bgBot} 100%)`,
                      border: '3px solid #1B0904',
                      boxShadow: isSelected
                        ? 'inset 0 0 0 3px #FFE85E, 0 0 20px rgba(255, 224, 90, 0.65), 0 4px 0 #1B0904'
                        : isHovered
                          ? 'inset 0 0 0 2.5px #FFD24C, 0 0 12px rgba(255, 210, 76, 0.4), 0 4px 0 #1B0904'
                          : `inset 0 0 0 2px ${copy.accent}88, 0 3px 0 #1B0904`,
                      transform: isSelected ? 'translateY(-2px)' : isHovered ? 'translateY(-1px)' : 'none',
                      transition: 'transform 100ms ease, box-shadow 100ms ease',
                    }}
                  >
                    {/* 顶行：属性胶囊 + 黄金1星 */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span
                        style={{
                          padding: '2px 9px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 900,
                          color: '#FFFFFF',
                          background: elMeta.bg,
                          border: '2px solid #1B0904',
                        }}
                      >
                        {elMeta.fullName}
                      </span>
                      <StarTierBadge metal="gold" stars={1} label="黄金1星" />
                    </div>

                    {/* 编号与名称 */}
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 6 }}>
                      <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#FFE48A' }}>
                        {dexText}
                      </span>
                      <span
                        className="stroke-text"
                        style={{ fontSize: 19, fontWeight: 900, color: '#FFFDF5' }}
                      >
                        {spec.name}
                      </span>
                    </div>

                    {/* 大号精灵展示台 + 贴地椭圆阴影 */}
                    <div
                      style={{
                        position: 'relative',
                        height: 136,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {(isSelected || isHovered) && (
                        <>
                          <SparkleStar
                            size={18}
                            style={{ position: 'absolute', top: 6, left: 18, animation: 'gentleFloat 1s ease-in-out infinite' }}
                          />
                          <SparkleStar
                            size={15}
                            color="#FFFDF0"
                            style={{ position: 'absolute', top: 18, right: 20, animation: 'gentleFloat 1.3s ease-in-out infinite' }}
                          />
                        </>
                      )}
                      <div
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          bottom: 6,
                          width: 98,
                          height: 18,
                          borderRadius: '50%',
                          background: 'rgba(12, 4, 2, 0.48)',
                        }}
                      />
                      <SafeSpriteThumb
                        speciesId={sid}
                        alt={spec.name}
                        size={132}
                        className="sprite-idle"
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          filter: 'drop-shadow(0 4px 5px rgba(0,0,0,0.45))',
                        }}
                      />
                    </div>

                    {/* 3 条彩色迷你属性条：体力 / 攻击 / 速度 */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {bars.map((b) => {
                        const w = Math.max(24, Math.min(100, Math.round((b.val / 85) * 100)));
                        return (
                          <div
                            key={b.label}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '32px 1fr 28px',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <span style={{ fontSize: 12, fontWeight: 800, color: '#FFF2CC' }}>
                              {b.label}
                            </span>
                            <div
                              style={{
                                height: 9,
                                borderRadius: 999,
                                background: '#160804',
                                border: '1.5px solid #1B0904',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${w}%`,
                                  height: '100%',
                                  background: b.color,
                                  borderRadius: 999,
                                }}
                              />
                            </div>
                            <span
                              className="tabular"
                              style={{ fontSize: 12, fontWeight: 900, color: '#FFE89E', textAlign: 'right' }}
                            >
                              {b.val}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* 一行定位标语 + 可爱动作描写 */}
                    <div style={{ textAlign: 'center', marginTop: 2 }}>
                      <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE866', lineHeight: 1.25 }}>
                        {copy.role}
                      </div>
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 12,
                          fontWeight: 700,
                          color: '#F5E7CC',
                          lineHeight: 1.25,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {copy.mood}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 底部紧凑确认栏 */}
            <div
              className="ghibli-section"
              style={{
                padding: '9px 16px',
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 8,
                    background: 'var(--gh-wood-deep)',
                    border: '2px solid var(--gh-brass-rim)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <SafeSpriteThumb speciesId={starterId} alt={activeStarterSpec.name} size={38} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 900, color: 'var(--gh-parch-ink)' }}>
                    已选择：{activeStarterSpec.name}（{STARTER_COPY[starterId].role}）
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gh-parch-sub)' }}>
                    选定后它将一直陪伴你，不能放回仓库哦！
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="ghibli-btn ghibli-btn--meadow"
                disabled={submitting}
                onClick={() => {
                  if (submitting) return;
                  onConfirm({
                    name: name.trim() || RANDOM_TRAINER_NAMES[0],
                    gender,
                    starterId,
                  });
                }}
                style={{
                  padding: '10px 32px',
                  fontSize: 16,
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  opacity: submitting ? 0.8 : 1,
                  cursor: submitting ? 'not-allowed' : 'pointer',
                }}
              >
                {submitting ? (
                  <>
                    <InlineSpinner size={15} tone="ink" />
                    <span>正在出发...</span>
                  </>
                ) : (
                  '就决定是你了！'
                )}
              </button>
            </div>
          </div>
        </GhibliFrame>
      )}
    </div>
  );
};
