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
import { HandPaintedIcon, SpriteBallIcon, StarTierBadge } from './Icons.tsx';
import { J92PokeOrb, J92StageShell } from '../ui/j92/index.tsx';
export { LoginScreen, type LoginScreenProps } from './LoginScreen.tsx';

// ==================== 共享常量与小组件 ====================

const HOT_NEWS_ITEMS: ReadonlyArray<{
  icon: string;
  lead: string;
  accent: string;
  tint: string;
}> = [
  {
    icon: './assets/ui/icon_summon.png',
    lead: '周末生态区',
    accent: '异色概率 3 倍',
    tint: 'rgba(18, 92, 148, 0.56)',
  },
  {
    icon: './assets/ui/icon_quiz.png',
    lead: '趣味答题',
    accent: '赢海量珍珠',
    tint: 'rgba(162, 74, 14, 0.52)',
  },
  {
    icon: './assets/ui/icon_challenge.png',
    lead: '梦幻之塔',
    accent: '七层闯关开启',
    tint: 'rgba(32, 74, 140, 0.54)',
  },
];

const PROLOGUE_LINES: readonly string[] = [
  '50 年前，人们以一种神秘的果子为原型发明了精灵球，开启了精灵的时代。',
  '人们和精灵相亲相爱，共同生活在这座阳光灿烂的趣丸岛上。',
  '每一年，年满 10 岁的少年都会踏上旅程，向着「王者之战」的冠军进发！',
];

const PROLOGUE_ACT_MS = 4300;

type GraphicsQuality = 'high' | 'normal' | 'smooth';
const QUALITY_STORAGE_KEY = 'snjlw_quality';

const QUALITY_OPTIONS: ReadonlyArray<{ id: GraphicsQuality; label: string }> = [
  { id: 'high', label: '高清' },
  { id: 'normal', label: '普通' },
  { id: 'smooth', label: '流畅' },
];

function readSavedQuality(): GraphicsQuality {
  try {
    const raw = window.localStorage.getItem(QUALITY_STORAGE_KEY);
    if (raw === 'high' || raw === 'normal' || raw === 'smooth') return raw;
  } catch {
    // 忽略隐私模式存储限制
  }
  return 'high';
}

type CoverInfoKey = 'fav' | 'desktop' | 'parents';

const COVER_INFO_COPY: Record<CoverInfoKey, { title: string; body: string }> = {
  fav: {
    title: '收藏游戏',
    body: '按 Ctrl+D（Mac 按 ⌘+D）即可收藏《少年精灵王》，下次一键回到趣丸岛！',
  },
  desktop: {
    title: '桌面图标',
    body: '在页面菜单选择「添加到桌面 / 创建快捷方式」，就能在桌面直接启动啦！',
  },
  parents: {
    title: '家长须知',
    body: '绿色健康精灵养成游戏，无充值扣费项目，建议每游玩 30 分钟远眺休息。',
  },
};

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

// ==================== 1. SplashScreen（2014-09-04 经典金属底栏 + 肥皂泡四钮 + 金色齿轮 START） ====================

export interface SplashScreenProps {
  onStart: () => void;
  onRegister?: () => void;
  onOpenPrologue?: () => void;
  onReplayPrologue?: () => void;
  /** 保留可选属性以兼容外部调用，封面保持纯净不渲染 */
  onOpenMuseum?: () => void;
  onOpenUpdates?: () => void;
  muted: boolean;
  onToggleMute: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const COVER_BUBBLE_ASSET: Record<'fav' | 'desktop' | 'register' | 'parents', string> = {
  fav: './assets/ui/splash_icon_fav.png',
  desktop: './assets/ui/splash_icon_desktop.png',
  register: './assets/ui/splash_icon_register.png',
  parents: './assets/ui/splash_icon_parents.png',
};

const CoverSoapBubbleButton: React.FC<{
  kind: 'fav' | 'desktop' | 'register' | 'parents';
  label: string;
  active?: boolean;
  onClick: () => void;
}> = ({ kind, label, active = false, onClick }) => (
  <button
    type="button"
    className="splash-bubble-btn"
    onClick={onClick}
    aria-label={label}
    aria-pressed={kind === 'register' ? undefined : active}
    style={{
      position: 'relative',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      padding: 0,
      width: 112,
      background: 'transparent',
      border: 'none',
      cursor: 'pointer',
      transform: active ? 'translateY(-4px) scale(1.05)' : undefined,
    }}
  >
    {/* 1:1 2013–2014 晶莹虹彩肥皂泡 + 高清手绘 RGBA 图标（零 backdrop-filter） */}
    <span
      style={{
        position: 'relative',
        width: 62,
        height: 62,
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background:
          'radial-gradient(circle at 28% 22%, rgba(255, 255, 255, 0.82) 0%, rgba(226, 249, 255, 0.34) 24%, rgba(162, 224, 255, 0.14) 56%, rgba(255, 212, 240, 0.34) 84%, rgba(255, 255, 255, 0.78) 100%)',
        border: active ? '2px solid #FFF7B2' : '1.8px solid rgba(255, 255, 255, 0.9)',
        boxShadow: active
          ? '0 0 16px rgba(255, 232, 102, 0.9), inset 0 -7px 12px rgba(255, 200, 96, 0.45), inset 0 6px 10px rgba(255, 255, 255, 0.78), 0 4px 8px rgba(18, 7, 2, 0.48)'
          : 'inset 0 -7px 13px rgba(114, 208, 255, 0.36), inset 0 6px 10px rgba(255, 255, 255, 0.72), 0 4px 8px rgba(18, 7, 2, 0.44)',
      }}
    >
      <img
        src={assetUrl(COVER_BUBBLE_ASSET[kind])}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        style={{
          width: 46,
          height: 46,
          objectFit: 'contain',
          display: 'block',
          filter: 'drop-shadow(0 2px 3px rgba(27, 9, 4, 0.45))',
          pointerEvents: 'none',
        }}
      />
      {/* 泡泡左上角弯月果冻高光 */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 5,
          left: 10,
          width: 21,
          height: 11,
          borderRadius: '50%',
          background:
            'radial-gradient(ellipse at center, rgba(255,255,255,0.96) 0%, rgba(255,255,255,0.28) 58%, rgba(255,255,255,0) 80%)',
          transform: 'rotate(-30deg)',
          pointerEvents: 'none',
        }}
      />
      {/* 次级星点反光 */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 15,
          left: 7,
          width: 4.5,
          height: 4.5,
          borderRadius: '50%',
          background: 'rgba(255, 255, 255, 0.92)',
          pointerEvents: 'none',
        }}
      />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          bottom: 7,
          right: 11,
          width: 11,
          height: 5.5,
          borderRadius: '50%',
          background: 'rgba(255, 248, 214, 0.72)',
          transform: 'rotate(-24deg)',
          pointerEvents: 'none',
        }}
      />
    </span>

    {/* 1:1 橙金立体果冻六角铭牌 */}
    <span
      style={{
        marginTop: -8,
        padding: 2.2,
        background: '#1B0904',
        clipPath: 'polygon(9% 0%, 91% 0%, 100% 50%, 91% 100%, 9% 100%, 0% 50%)',
        filter: 'drop-shadow(0 3px 0 rgba(12, 4, 1, 0.9))',
      }}
    >
      <span
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: 96,
          padding: '2.5px 15px 3px',
          clipPath: 'polygon(8.5% 0%, 91.5% 0%, 100% 50%, 91.5% 100%, 8.5% 100%, 0% 50%)',
          background: active
            ? 'linear-gradient(180deg, #FFF7AE 0%, #FFC93E 36%, #F68D10 56%, #D84E04 100%)'
            : 'linear-gradient(180deg, #FFE878 0%, #FFB528 38%, #E9720A 58%, #BA3D04 100%)',
          boxShadow: 'inset 0 2px 0 rgba(255, 254, 232, 0.92), inset 0 -2px 0 rgba(112, 28, 2, 0.65)',
          fontSize: 13.5,
          fontWeight: 900,
          lineHeight: 1.24,
          color: '#FFFDF7',
          letterSpacing: '0.05em',
          WebkitTextStroke: '2.6px #3B1202',
          paintOrder: 'stroke fill',
          textShadow: '0 1.5px 0 #260A01',
          whiteSpace: 'nowrap',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 1,
            left: 8,
            right: 8,
            height: '44%',
            background: 'linear-gradient(180deg, rgba(255,255,255,0.44) 0%, rgba(255,255,255,0.04) 100%)',
            borderRadius: '999px',
            pointerEvents: 'none',
          }}
        />
        <span style={{ position: 'relative' }}>{label}</span>
      </span>
    </span>
  </button>
);

const StarburstHaloSvg: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 180 180"
    aria-hidden="true"
    style={{
      position: 'absolute',
      pointerEvents: 'none',
      animation: 'spinSlow 18s linear infinite',
      opacity: 0.88,
    }}
  >
    <defs>
      <radialGradient id="snStartRay" cx="50%" cy="50%" r="50%">
        <stop offset="52%" stopColor="#FFF7B0" stopOpacity="0.95" />
        <stop offset="78%" stopColor="#FFC92E" stopOpacity="0.48" />
        <stop offset="100%" stopColor="#FF9E1B" stopOpacity="0" />
      </radialGradient>
    </defs>
    {Array.from({ length: 16 }).map((_, i) => (
      <polygon
        key={i}
        points="90,4 97,62 83,62"
        fill="url(#snStartRay)"
        transform={`rotate(${i * 22.5} 90 90)`}
      />
    ))}
  </svg>
);

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onStart,
  onRegister,
  onOpenPrologue,
  onReplayPrologue,
  onOpenUpdates,
  muted,
  onToggleMute,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const [quality, setQuality] = useState<GraphicsQuality>(() => readSavedQuality());
  const [openInfo, setOpenInfo] = useState<CoverInfoKey | null>(null);
  const handlePrologue = onReplayPrologue ?? onOpenPrologue;

  const pickQuality = (next: GraphicsQuality) => {
    audio.playSfx('click');
    setQuality(next);
    try {
      window.localStorage.setItem(QUALITY_STORAGE_KEY, next);
    } catch {
      // 忽略存储限制
    }
  };

  const toggleInfo = (key: CoverInfoKey) => {
    audio.playSfx('click');
    setOpenInfo((prev) => (prev === key ? null : key));
  };

  const infoAnchorLeft: Record<CoverInfoKey, number> = {
    fav: 26,
    desktop: 162,
    parents: 646,
  };

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background: '#4EA8E5',
      }}
      onClick={() => {
        if (openInfo) setOpenInfo(null);
      }}
    >
      {/* 阳光重绘高清封面底图（零旧版自行车残影） */}
      <img
        src={assetUrl('./assets/maps/splash_cover.jpg')}
        alt="趣丸岛晨光"
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />

      {/* 轻量晨光闪烁星星与柔光边缘（纯 CSS/SVG，零 backdrop-filter） */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'radial-gradient(circle at 46% 18%, rgba(255, 250, 200, 0.28) 0%, transparent 48%), linear-gradient(180deg, rgba(20, 40, 74, 0.1) 0%, transparent 28%, transparent 74%, rgba(22, 10, 3, 0.44) 100%)',
        }}
      />
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 1 }}>
        <SparkleStar size={18} color="#FFFDF0" style={{ position: 'absolute', top: 34, left: 68, animation: 'gentleFloat 2.1s ease-in-out infinite' }} />
        <SparkleStar size={14} color="#FFE866" style={{ position: 'absolute', top: 82, left: 162, animation: 'gentleFloat 2.6s ease-in-out infinite' }} />
        <SparkleStar size={16} color="#FFF9CC" style={{ position: 'absolute', top: 48, right: 112, animation: 'gentleFloat 1.9s ease-in-out infinite' }} />
        <SparkleStar size={12} color="#B8F2FF" style={{ position: 'absolute', bottom: 152, left: 320, animation: 'gentleFloat 2.4s ease-in-out infinite' }} />
      </div>

      {/* 右上角晴空果冻光泽徽章（融入蓝天，取代厚重深褐圆钮） */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          right: 14,
          display: 'flex',
          gap: 7,
          zIndex: 5,
        }}
      >
        {[
          {
            key: 'mute',
            onClick: onToggleMute,
            label: muted ? '开启声音' : '静音',
            icon: muted ? <HandPaintedIcon name="soundOff" size={16} /> : <HandPaintedIcon name="soundOn" size={16} />,
          },
          {
            key: 'fs',
            onClick: onToggleFullscreen,
            label: isFullscreen ? '退出全屏' : '全屏',
            icon: isFullscreen ? <HandPaintedIcon name="fullscreenExit" size={15} /> : <HandPaintedIcon name="fullscreenEnter" size={15} />,
          },
        ].map((btn) => (
          <button
            key={btn.key}
            type="button"
            className="splash-sky-badge"
            onClick={btn.onClick}
            aria-label={btn.label}
            title={btn.label}
            style={{
              position: 'relative',
              width: 34,
              height: 34,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background:
                'linear-gradient(180deg, rgba(84, 186, 255, 0.92) 0%, rgba(28, 118, 206, 0.92) 56%, rgba(18, 78, 152, 0.96) 100%)',
              border: '2px solid #163056',
              boxShadow:
                'inset 0 0 0 1.5px rgba(255, 252, 232, 0.85), 0 2.5px 0 rgba(16, 40, 74, 0.72), 0 4px 10px rgba(14, 52, 96, 0.28)',
              color: '#FFFDF5',
              cursor: 'pointer',
              overflow: 'hidden',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 2,
                left: 4,
                right: 4,
                height: '46%',
                borderRadius: '50%',
                background: 'linear-gradient(180deg, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0.08) 100%)',
                pointerEvents: 'none',
              }}
            />
            <span style={{ position: 'relative', display: 'flex', filter: 'drop-shadow(0 1.2px 0 #102B4F)' }}>
              {btn.icon}
            </span>
          </button>
        ))}
      </div>

      {/* 1:1 2013 原版手写火焰橙金艺术字 Logo（真 RGBA 贴纸描边，零矩形横幅与黑底副标） */}
      <div
        style={{
          position: 'absolute',
          top: 4,
          left: '40.5%',
          transform: 'translateX(-50%)',
          zIndex: 3,
          pointerEvents: 'none',
        }}
      >
        <img
          src={assetUrl('./assets/ui/splash_logo.png')}
          alt="少年精灵王"
          draggable={false}
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          style={{
            width: 288,
            height: 'auto',
            display: 'block',
            filter:
              'drop-shadow(0 4px 0 rgba(27, 9, 4, 0.34)) drop-shadow(0 8px 18px rgba(18, 56, 108, 0.32))',
          }}
        />
      </div>

      {/* 1:1 2013–2014 官方封面左侧无硬框渐变飘带（本周热点 + 开场动画水晶播钮） */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 108,
          width: 312,
          zIndex: 3,
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          pointerEvents: 'none',
        }}
      >
        {/* 浮动粗描边标题（无矩形框） */}
        <div
          style={{
            paddingLeft: 18,
            marginBottom: 2,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span
            style={{
              fontSize: 20,
              fontWeight: 900,
              fontStyle: 'italic',
              letterSpacing: '0.06em',
              lineHeight: 1.1,
              color: '#FFE44D',
              WebkitTextStroke: '4.5px #2B1004',
              paintOrder: 'stroke fill',
              filter: 'drop-shadow(0 2px 0 #FFFFFF) drop-shadow(0 3px 4px rgba(18, 42, 76, 0.42))',
            }}
          >
            本周热点
          </span>
          {onOpenUpdates && (
            <button
              type="button"
              onClick={onOpenUpdates}
              aria-label="更新公告"
              title="查看版本更新公告"
              style={{
                pointerEvents: 'auto',
                cursor: 'pointer',
                padding: '2px 9px',
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 900,
                letterSpacing: '0.02em',
                color: '#3B1505',
                background: 'linear-gradient(180deg, #FFF5B0 0%, #F9C63B 58%, #E59615 100%)',
                border: '1.8px solid #3D1706',
                boxShadow:
                  'inset 0 1px 0 rgba(255,255,255,0.8), 0 2px 0 #3D1706, 0 2px 5px rgba(15,35,68,0.35)',
                lineHeight: 1.35,
              }}
            >
              更新公告
            </button>
          )}
        </div>

        {/* 3 条左实右透渐隐飘带 + 手绘光泽圆徽章 + 原版双色粗描边漫画字 */}
        {HOT_NEWS_ITEMS.map((item) => (
          <div
            key={item.lead}
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              gap: 9,
              height: 35,
              padding: '0 28px 0 14px',
              background: `linear-gradient(90deg, ${item.tint} 0%, ${item.tint.replace(/0\.\d+\)/, '0.32)')} 60%, rgba(18, 56, 108, 0) 100%)`,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 26,
                height: 1.2,
                background:
                  'linear-gradient(90deg, rgba(255,252,224,0.72) 0%, rgba(255,252,224,0.28) 58%, rgba(255,252,224,0) 100%)',
              }}
            />
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 40,
                height: 1,
                background:
                  'linear-gradient(90deg, rgba(255,232,160,0.45) 0%, rgba(255,232,160,0) 85%)',
              }}
            />
            <img
              src={assetUrl(item.icon)}
              alt=""
              aria-hidden="true"
              draggable={false}
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              style={{
                width: 31,
                height: 31,
                objectFit: 'contain',
                flexShrink: 0,
                filter: 'drop-shadow(0 2px 3px rgba(15, 28, 52, 0.55))',
              }}
            />
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, whiteSpace: 'nowrap' }}>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 900,
                  color: '#FFE566',
                  WebkitTextStroke: '3.4px #2B1004',
                  paintOrder: 'stroke fill',
                  filter: 'drop-shadow(0 1.5px 1px rgba(10, 22, 46, 0.45))',
                }}
              >
                {item.lead}
              </span>
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 900,
                  color: '#FFFFFF',
                  WebkitTextStroke: '3px #0E4A8A',
                  paintOrder: 'stroke fill',
                  filter: 'drop-shadow(0 1.5px 1px rgba(10, 22, 46, 0.42))',
                }}
              >
                {item.accent}
              </span>
            </div>
          </div>
        ))}

        {/* 轻盈悬浮「开场动画」飘带钮（零厚重黑褐矩形块） */}
        {handlePrologue && (
          <button
            type="button"
            className="splash-prologue-ribbon"
            onClick={handlePrologue}
            aria-label="开场动画"
            style={{
              position: 'relative',
              marginTop: 10,
              width: 244,
              height: 44,
              padding: '0 24px 0 12px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              border: 'none',
              cursor: 'pointer',
              textAlign: 'left',
              pointerEvents: 'auto',
              background:
                'linear-gradient(90deg, rgba(16, 42, 92, 0.68) 0%, rgba(28, 72, 138, 0.42) 64%, rgba(28, 72, 138, 0) 100%)',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 18,
                height: 1.5,
                background:
                  'linear-gradient(90deg, rgba(255,232,120,0.88) 0%, rgba(255,232,120,0.25) 65%, rgba(255,232,120,0) 100%)',
              }}
            />
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 32,
                height: 1.2,
                background:
                  'linear-gradient(90deg, rgba(140,218,255,0.6) 0%, rgba(140,218,255,0) 90%)',
              }}
            />
            <img
              src={assetUrl('./assets/ui/splash_icon_play.png')}
              alt=""
              aria-hidden="true"
              draggable={false}
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              style={{
                width: 42,
                height: 42,
                objectFit: 'contain',
                flexShrink: 0,
                filter: 'drop-shadow(0 2px 5px rgba(10, 26, 64, 0.55))',
              }}
            />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1, whiteSpace: 'nowrap' }}>
              <span
                style={{
                  fontSize: 15.5,
                  fontWeight: 900,
                  lineHeight: 1.15,
                  color: '#FFF08A',
                  letterSpacing: '0.04em',
                  WebkitTextStroke: '3.4px #241004',
                  paintOrder: 'stroke fill',
                }}
              >
                开场动画
              </span>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 900,
                  lineHeight: 1.15,
                  color: '#E8F7FF',
                  textShadow: '0 1.5px 2px rgba(8, 24, 56, 0.9)',
                }}
              >
                重温趣丸岛物语
              </span>
            </span>
          </button>
        )}
      </div>

      {/* 1:1 2014 官方斜切绿勾画质窄条（左下方草地空域，与肥皂泡留足 20px 呼吸距） */}
      <div
        role="radiogroup"
        aria-label="画面品质"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: 20,
          bottom: 114,
          zIndex: 5,
          padding: 2,
          background: 'linear-gradient(180deg, #F5A938 0%, #9E4E0A 100%)',
          clipPath: 'polygon(9px 0%, 100% 0%, calc(100% - 9px) 100%, 0% 100%)',
          filter: 'drop-shadow(0 2.5px 0 rgba(16, 6, 2, 0.85))',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0,
            padding: '2.5px 12px',
            background: 'linear-gradient(180deg, rgba(32, 16, 8, 0.94) 0%, rgba(12, 5, 2, 0.96) 100%)',
            clipPath: 'polygon(8px 0%, 100% 0%, calc(100% - 8px) 100%, 0% 100%)',
          }}
        >
          {QUALITY_OPTIONS.map((opt, idx) => {
            const isChecked = quality === opt.id;
            return (
              <React.Fragment key={opt.id}>
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    style={{
                      width: 1.5,
                      height: 15,
                      background: 'linear-gradient(180deg, rgba(245,169,56,0.2) 0%, rgba(245,169,56,0.75) 50%, rgba(245,169,56,0.2) 100%)',
                      margin: '0 6px',
                      transform: 'skewX(-18deg)',
                    }}
                  />
                )}
                <button
                  type="button"
                  role="radio"
                  aria-checked={isChecked}
                  onClick={() => pickQuality(opt.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4.5,
                    padding: '1.5px 3px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 12.5,
                    fontWeight: 900,
                    color: isChecked ? '#FFFBE0' : '#BFA37C',
                    textShadow: '0 1.5px 0 #120602',
                    whiteSpace: 'nowrap',
                    transition: 'color 100ms ease, transform 100ms ease',
                  }}
                >
                  <span
                    style={{
                      width: 17,
                      height: 17,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: isChecked
                        ? 'radial-gradient(circle at 35% 28%, #D8FF72 0%, #64E014 55%, #1E7E04 100%)'
                        : 'radial-gradient(circle at 50% 50%, rgba(74, 42, 18, 0.72) 0%, rgba(24, 10, 4, 0.9) 100%)',
                      border: isChecked ? '1.5px solid #103A02' : '1.5px solid rgba(208, 138, 48, 0.55)',
                      boxShadow: isChecked
                        ? '0 0 6px rgba(132, 248, 52, 0.7), inset 0 1px 1px rgba(255,255,255,0.85)'
                        : 'inset 0 1px 2px rgba(0,0,0,0.8)',
                    }}
                  >
                    {isChecked && (
                      <svg width={11} height={11} viewBox="0 0 14 14" aria-hidden="true">
                        <path
                          d="M2.4 7.4L5.8 10.8L11.8 3.6"
                          fill="none"
                          stroke="#0D3602"
                          strokeWidth="3.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M2.4 7.4L5.8 10.8L11.8 3.6"
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                  <span>{opt.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* 肥皂泡按钮内联暖羊皮纸提示气泡（绝不使用原生 alert） */}
      {openInfo && (
        <div
          className="parchment-box"
          role="dialog"
          aria-label={COVER_INFO_COPY[openInfo].title}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            left: infoAnchorLeft[openInfo],
            bottom: 122,
            width: 288,
            padding: '11px 14px 12px',
            borderRadius: 12,
            zIndex: 7,
            background: 'linear-gradient(180deg, #FFFBE8 0%, #F8E1A4 100%)',
            animation: 'modalPop 150ms ease-out',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 5,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 900, color: '#3B1404' }}>
              {COVER_INFO_COPY[openInfo].title}
            </span>
            <button
              type="button"
              onClick={() => setOpenInfo(null)}
              aria-label="关闭提示"
              style={{
                width: 22,
                height: 22,
                borderRadius: 5,
                background: 'linear-gradient(180deg, #FFE85E 0%, #E89412 100%)',
                border: '1.8px solid #1B0904',
                color: '#2B0F02',
                fontSize: 13,
                fontWeight: 900,
                lineHeight: 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              ×
            </button>
          </div>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              fontWeight: 800,
              lineHeight: 1.5,
              color: '#4E2208',
            }}
          >
            {COVER_INFO_COPY[openInfo].body}
          </p>
        </div>
      )}

      {/* 底部暗古铜金属横栏（留出最底 23px 完整八句健康上网公告条） */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 23,
          height: 48,
          zIndex: 4,
          background: 'linear-gradient(180deg, #33180C 0%, #160904 100%)',
          borderTop: '3px solid #E29B32',
          boxShadow: '0 -2.5px 0 #1B0904, inset 0 2px 0 rgba(255, 238, 178, 0.52)',
        }}
      >
        {/* 金属护栏斜切金边装饰肩部 */}
        <div
          style={{
            position: 'absolute',
            left: 26,
            right: 26,
            top: -11,
            height: 11,
            background: '#1B0904',
            clipPath:
              'polygon(2% 0%, 37% 0%, 39% 100%, 61% 100%, 63% 0%, 98% 0%, 100% 100%, 0% 100%)',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 3,
              right: 3,
              top: 2.5,
              bottom: 0,
              background: 'linear-gradient(180deg, #542815 0%, #2A140B 100%)',
              borderTop: '2px solid #D8902C',
              clipPath:
                'polygon(2% 0%, 37% 0%, 39% 100%, 61% 100%, 63% 0%, 98% 0%, 100% 100%, 0% 100%)',
            }}
          />
        </div>
        {/* 中央六角古铜底座 */}
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 0,
            transform: 'translateX(-50%)',
            width: 214,
            height: 62,
            background: '#D8902C',
            clipPath: 'polygon(16% 0%, 84% 0%, 100% 52%, 86% 100%, 14% 100%, 0% 52%)',
            boxShadow: '0 0 0 2px #1B0904',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 3,
              background: 'linear-gradient(180deg, #6E3415 0%, #2C1207 68%, #160804 100%)',
              clipPath: 'polygon(16% 0%, 84% 0%, 100% 52%, 86% 100%, 14% 100%, 0% 52%)',
            }}
          />
        </div>
      </div>

      {/* 底栏交互层：左 2 肥皂泡 + 中央金色齿轮 START + 右 2 肥皂泡 */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 23,
          height: 118,
          zIndex: 5,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        {/* 左侧 2 枚肥皂泡按钮 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 28,
            paddingBottom: 7,
            marginRight: 44,
            pointerEvents: 'auto',
          }}
        >
          <CoverSoapBubbleButton
            kind="fav"
            label="收藏游戏"
            active={openInfo === 'fav'}
            onClick={() => toggleInfo('fav')}
          />
          <CoverSoapBubbleButton
            kind="desktop"
            label="桌面图标"
            active={openInfo === 'desktop'}
            onClick={() => toggleInfo('desktop')}
          />
        </div>

        {/* 中央 1:1 2013 原版红银发光精灵球「开始 START」主钮 */}
        <div
          style={{
            position: 'relative',
            width: 128,
            height: 128,
            marginBottom: -2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'auto',
            flexShrink: 0,
          }}
        >
          <StarburstHaloSvg size={166} />
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              width: 148,
              height: 148,
              borderRadius: '50%',
              background:
                'radial-gradient(circle, rgba(255, 242, 134, 0.85) 0%, rgba(255, 184, 38, 0.36) 52%, transparent 74%)',
              animation: 'pulseRing 1.9s ease-in-out infinite',
              pointerEvents: 'none',
            }}
          />
          <button
            type="button"
            className="start-ball-btn"
            onClick={onStart}
            aria-label="开始游戏"
            style={{
              width: 122,
              height: 122,
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              filter: 'drop-shadow(0 6px 10px rgba(18, 6, 2, 0.72))',
            }}
          >
            <img
              src={assetUrl('./assets/ui/splash_start_ball.png')}
              alt="开始 START"
              draggable={false}
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block',
                pointerEvents: 'none',
              }}
            />
            <span
              style={{
                position: 'absolute',
                opacity: 0.001,
                fontSize: 1,
                pointerEvents: 'none',
              }}
            >
              开始 START
            </span>
          </button>
        </div>

        {/* 右侧 2 枚肥皂泡按钮 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 28,
            paddingBottom: 7,
            marginLeft: 44,
            pointerEvents: 'auto',
          }}
        >
          <CoverSoapBubbleButton
            kind="register"
            label="注册账号"
            onClick={() => {
              setOpenInfo(null);
              (onRegister ?? onStart)();
            }}
          />
          <CoverSoapBubbleButton
            kind="parents"
            label="家长须知"
            active={openInfo === 'parents'}
            onClick={() => toggleInfo('parents')}
          />
        </div>
      </div>

      {/* 1:1 经典底部完整八句健康上网公告镶金条 */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 23,
          zIndex: 5,
          background: '#0D0502',
          borderTop: '1.5px solid #9E5E1A',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '2px 24px 3px',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 888,
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 3,
            background: 'linear-gradient(180deg, #32180A 0%, #190A04 100%)',
            border: '1px solid rgba(226, 155, 50, 0.72)',
            fontSize: 10.5,
            fontWeight: 800,
            color: '#FBE096',
            letterSpacing: '0.02em',
            whiteSpace: 'nowrap',
            textShadow: '0 1px 0 #0B0401',
          }}
        >
          健康上网公告：抵制不良游戏　拒绝盗版游戏　注意自我保护　谨防受骗上当　适度游戏益脑　沉迷游戏伤身　合理安排时间　享受健康生活
        </div>
      </div>
    </div>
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

  const handleQuickJump = () => {
    const raw = jumpCode.trim();
    if (!raw) {
      setJumpError(null);
      audio.playSfx('click');
      onConfirm(picked);
      return;
    }
    const isNumeric = /^\d+$/.test(raw);
    const parsed = isNumeric ? Number(raw) : NaN;
    const target =
      Number.isInteger(parsed) && parsed > 0
        ? SERVERS.find((s) => Number(s.code) === parsed)
        : undefined;
    if (target) {
      setJumpError(null);
      const full = `${target.code} ${target.name}`;
      setPicked(full);
      audio.playSfx('click');
      onConfirm(full);
    } else {
      audio.playSfx('errorBuzz');
      setJumpError(`没找到该服号，请输入 1~${SERVERS.length} 号服务器哦！`);
    }
  };

  return (
    <J92StageShell
      title="选择服务器"
      leftSlot={
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="j92-plaque-btn"
            onClick={() => {
              audio.playSfx('click');
              onBack();
            }}
          >
            <UiIcon name="goal" size={18} />
            <span>返回登录</span>
          </button>
          <span
            className="tabular"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 11px',
              borderRadius: 999,
              border: '1.8px solid #1E0B03',
              background: 'linear-gradient(180deg, #4B210B 0%, #2C1004 100%)',
              boxShadow: 'inset 0 1px 0 rgba(255, 240, 184, 0.24), 0 1.5px 0 #1E0B03',
              color: '#FFF4C2',
              fontSize: 12.5,
              fontWeight: 900,
              whiteSpace: 'nowrap',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: totalOnline > 0 ? '#4ADE80' : '#FACC15',
                border: '1.2px solid #1E0B03',
                flexShrink: 0,
              }}
            />
            全岛当前在线 {totalOnline} 位训练师
          </span>
        </div>
      }
      rightSlot={
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <svg width={26} height={22} viewBox="0 0 28 22" aria-hidden="true">
            <polygon points="2,2 10,2 17,11 10,20 2,20 9,11" fill="#4ADE80" stroke="#0C2B08" strokeWidth="1.8" strokeLinejoin="round" />
            <polygon points="12,2 20,2 27,11 20,20 12,20 19,11" fill="#86EFAC" stroke="#0C2B08" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
          <button
            type="button"
            className="j92-plaque-btn is-gold"
            onClick={() => {
              audio.playSfx('click');
              onConfirm('0001 源深镇');
            }}
            style={{ fontSize: 15, padding: '5px 20px' }}
          >
            快速进入
          </button>
        </div>
      }
      innerStyle={{
        padding: '22px 46px 14px',
        justifyContent: 'space-between',
        gap: 12,
      }}
      footer={
        <>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 900, color: '#FFE9A8' }}>
            <J92PokeOrb size={24} variant="normal" />
            普通服务器
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 900, color: '#FFE9A8' }}>
            <J92PokeOrb size={24} variant="friend" />
            好友所在服
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 900, color: '#FFE9A8' }}>
            <YellowStar filled size={19} />
            当前在线人数
          </span>
        </>
      }
    >
      {/* 1:1 2013 2 列 × 4 行 精灵球 + 斜切暗红/薰衣草紫亮条 (7k7k_v1_01b) */}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gridTemplateRows: 'repeat(4, minmax(0, 1fr))',
          columnGap: 36,
          rowGap: 14,
          alignItems: 'center',
        }}
      >
        {SERVERS.map((srv) => {
          const fullName = `${srv.code} ${srv.name}`;
          const isPicked = picked === fullName;
          const liveStat = statsByCode.get(srv.code);
          const onlineCount = liveStat ? liveStat.onlineCount : 0;
          const friendOnlineCount = liveStat ? liveStat.friendOnlineCount : 0;
          const hasFriendOnline = friendOnlineCount > 0;
          const congestion = getServerCongestion(onlineCount);
          const editorialTag = srv.tag && srv.tag !== '好友在线' ? srv.tag : null;
          return (
            <button
              key={srv.code}
              type="button"
              className={`j92-srv-row${isPicked ? ' is-selected' : ''}`}
              aria-pressed={isPicked}
              onClick={() => {
                audio.playSfx('click');
                setPicked(fullName);
                setJumpError(null);
              }}
              onDoubleClick={() => onConfirm(fullName)}
            >
              <span className="j92-srv-orb">
                <J92PokeOrb size={40} variant={hasFriendOnline ? 'friend' : 'normal'} />
              </span>
              <span className="j92-srv-bar">
                <span
                  className="tabular"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    minWidth: 0,
                    fontSize: 14.5,
                    fontWeight: 900,
                    letterSpacing: '0.03em',
                    color: isPicked ? '#24143D' : '#F6DEC0',
                    textShadow: isPicked
                      ? '0 1px 0 rgba(255,255,255,0.72)'
                      : '0 1.5px 0 #160402',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {srv.code} {srv.name}
                  </span>
                  {editorialTag && (
                    <span
                      style={{
                        padding: '0.5px 5px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 900,
                        background: isPicked ? '#8E4A20' : '#F5B82E',
                        color: isPicked ? '#FFF7DF' : '#2B1203',
                        border: '1px solid #1E0B03',
                        textShadow: 'none',
                        flexShrink: 0,
                      }}
                    >
                      {editorialTag}
                    </span>
                  )}
                  {hasFriendOnline && (
                    <span
                      className="tabular"
                      style={{
                        padding: '0.5px 5px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 900,
                        background: isPicked ? '#4C1D95' : '#2563EB',
                        color: '#FFFFFF',
                        border: '1px solid #1E0B03',
                        textShadow: 'none',
                        flexShrink: 0,
                      }}
                    >
                      好友在线 ({friendOnlineCount})
                    </span>
                  )}
                </span>
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
                  title={`${congestion.label} · 当前 ${onlineCount} 人在线`}
                >
                  <span
                    className="tabular"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '1px 7px',
                      borderRadius: 999,
                      border: '1.2px solid #1E0B03',
                      background: isPicked ? '#4A1E05' : 'rgba(28, 10, 4, 0.72)',
                      color: onlineCount > 0 ? '#A7F3D0' : '#F6DEC0',
                      fontSize: 11,
                      fontWeight: 900,
                      textShadow: 'none',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: onlineCount > 0 ? '#4ADE80' : '#D4B591',
                        flexShrink: 0,
                      }}
                    />
                    {onlineCount} 人在线
                  </span>
                  <span
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }}
                    aria-label={`${congestion.stars}星${congestion.label}，当前${onlineCount}人在线`}
                  >
                    {Array.from({ length: congestion.stars }, (_, i) => (
                      <YellowStar key={i} filled size={15} />
                    ))}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* 底部原版三段栏：当前选中 / 1/1 / 服号直达 + GO! */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: 12,
          paddingTop: 6,
        }}
      >
        <div>
          <span
            className="j92-plaque-btn tabular"
            style={{ cursor: 'default', fontSize: 12.5, color: '#F5D39E' }}
          >
            已选 · {picked}
          </span>
        </div>

        <span className="tabular" style={{ fontSize: 13.5, fontWeight: 900, color: '#F2CFB0', letterSpacing: '0.1em' }}>
          1/1
        </span>

        <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
          {jumpError && (
            <div
              role="alert"
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 5px)',
                right: 0,
                padding: '2.5px 9px',
                borderRadius: 4,
                background: 'linear-gradient(180deg, #6E1510 0%, #420B08 100%)',
                border: '1.5px solid #F87171',
                color: '#FFE4E0',
                fontSize: 11.5,
                fontWeight: 900,
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.65)',
                pointerEvents: 'none',
                zIndex: 6,
              }}
            >
              {jumpError}
            </div>
          )}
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
            className="j92-field-input tabular"
            style={{
              width: 96,
              height: 29,
              fontSize: 12.5,
              textAlign: 'center',
              padding: '0 8px',
              borderColor: jumpError ? '#F87171' : undefined,
            }}
          />
          <button
            type="button"
            className="j92-plaque-btn is-gold"
            onClick={handleQuickJump}
            aria-label="进入服务器"
            style={{ padding: '4px 20px', fontSize: 15, letterSpacing: '0.08em' }}
          >
            GO!
          </button>
        </div>
      </div>
    </J92StageShell>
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
                  opacity: submitting ? 0.72 : 1,
                  cursor: submitting ? 'not-allowed' : 'pointer',
                }}
              >
                {submitting ? '正在出发...' : '就决定是你了！'}
              </button>
            </div>
          </div>
        </GhibliFrame>
      )}
    </div>
  );
};
