import React from 'react';
import { CloudRain, Moon, Snowflake, Sun, Wind } from 'lucide-react';

/**
 * 标志性《少年精灵王》红白精灵球 SVG — 正中央为金色正三角形扣徽（非圆钮！）
 */
export const SpriteBallIcon: React.FC<{
  size?: number;
  variant?: 'normal' | 'great' | 'ultra' | 'master' | 'fainted' | 'dim';
  className?: string;
}> = ({ size = 24, variant = 'normal', className }) => {
  const topColor =
    variant === 'great' ? '#2563EB'
      : variant === 'ultra' ? '#27272A'
        : variant === 'master' ? '#7E22CE'
          : variant === 'fainted' ? '#6B7280'
            : variant === 'dim' ? '#3B2822'
              : '#E52521';
  const botColor = variant === 'fainted' ? '#9CA3AF' : variant === 'dim' ? '#2B1B17' : '#FAF8F5';
  const triColor =
    variant === 'master' ? '#FF5EC4'
      : variant === 'fainted' ? '#D1D5DB'
        : variant === 'dim' ? '#5C3C2A'
          : '#F7C948';
  const stroke = variant === 'dim' ? '#140906' : '#23140E';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'inline-block' }}
    >
      <circle cx="32" cy="32" r="28" fill={botColor} stroke={stroke} strokeWidth="5" />
      <path d="M 4 32 A 28 28 0 0 1 60 32 Z" fill={topColor} stroke={stroke} strokeWidth="5" />
      {variant !== 'dim' && variant !== 'fainted' && (
        <ellipse cx="22" cy="17" rx="8" ry="4.5" transform="rotate(-24 22 17)" fill="rgba(255,255,255,0.42)" />
      )}
      {variant === 'ultra' && (
        <path d="M 16 12 L 24 26 L 40 26 L 48 12" fill="none" stroke="#F7C948" strokeWidth="4" strokeLinecap="round" />
      )}
      {variant === 'great' && (
        <>
          <path d="M 12 20 L 22 14" stroke="#EF4444" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M 52 20 L 42 14" stroke="#EF4444" strokeWidth="4.5" strokeLinecap="round" />
        </>
      )}
      <rect x="4" y="28.5" width="56" height="7" fill={stroke} />
      {/* 标志性金色正三角形扣徽 */}
      <polygon
        points="32,18 45,41 19,41"
        fill={triColor}
        stroke={stroke}
        strokeWidth="3.8"
        strokeLinejoin="round"
      />
      {variant !== 'dim' && (
        <polygon points="32,24 39,37 25,37" fill={variant === 'fainted' ? '#E5E7EB' : '#FFF4B8'} />
      )}
    </svg>
  );
};

/**
 * 经典火焰橙金《少年精灵王》Logo（3D 斜面立体漫画字 + 放射金翼 + 顶部金三角精灵球 + 金属副铭牌）
 */
export const GameTitleLogo: React.FC<{ width?: number }> = ({ width = 340 }) => (
  <svg
    viewBox="0 0 460 144"
    width={width}
    role="img"
    aria-label="少年精灵王"
    style={{
      display: 'block',
      filter: 'drop-shadow(0 6px 10px rgba(32, 10, 2, 0.58))',
      overflow: 'visible',
    }}
  >
    <defs>
      <linearGradient id="logoGoldGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FFFDE0" />
        <stop offset="28%" stopColor="#FFE047" />
        <stop offset="62%" stopColor="#F99212" />
        <stop offset="100%" stopColor="#C82808" />
      </linearGradient>
      <linearGradient id="logoWingGold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FFF7B0" />
        <stop offset="48%" stopColor="#FFC82E" />
        <stop offset="100%" stopColor="#D96707" />
      </linearGradient>
      <linearGradient id="logoRibbon" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#8F180D" />
        <stop offset="28%" stopColor="#DC4C12" />
        <stop offset="50%" stopColor="#FFB52E" />
        <stop offset="72%" stopColor="#DC4C12" />
        <stop offset="100%" stopColor="#8F180D" />
      </linearGradient>
      <linearGradient id="logoSubPlate" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#4A210F" />
        <stop offset="52%" stopColor="#260E06" />
        <stop offset="100%" stopColor="#140602" />
      </linearGradient>
    </defs>

    {/* 放射黄金漫画翼羽底座 */}
    <polygon
      points="46,74 8,44 68,46 50,24 114,32 162,16 230,22 298,16 346,32 410,24 392,46 452,44 414,74 434,96 346,102 230,112 114,102 26,96"
      fill="url(#logoWingGold)"
      stroke="#2D0C03"
      strokeWidth="5"
      strokeLinejoin="round"
    />
    {/* 内层炽焰丝带底板 */}
    <polygon
      points="66,76 34,58 92,52 146,36 230,30 314,36 368,52 426,58 394,76 410,92 332,98 230,104 128,98 50,92"
      fill="url(#logoRibbon)"
      stroke="#3D1206"
      strokeWidth="3.5"
      strokeLinejoin="round"
    />

    {/* 主标题白底贴纸外描边 */}
    <text
      x="230"
      y="92"
      textAnchor="middle"
      fontSize="64"
      fontWeight="900"
      fill="#FFF9E6"
      stroke="#FFF9E6"
      strokeWidth="18"
      strokeLinejoin="round"
      letterSpacing="2"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      少年精灵王
    </text>
    {/* 3D 立体下坠暗棕投影 */}
    <text
      x="230"
      y="97"
      textAnchor="middle"
      fontSize="64"
      fontWeight="900"
      fill="#4D1405"
      stroke="#4D1405"
      strokeWidth="11"
      strokeLinejoin="round"
      letterSpacing="2"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      少年精灵王
    </text>
    {/* 深棕漫画墨线描边 */}
    <text
      x="230"
      y="92"
      textAnchor="middle"
      fontSize="64"
      fontWeight="900"
      fill="#2B0B03"
      stroke="#2B0B03"
      strokeWidth="10.5"
      strokeLinejoin="round"
      letterSpacing="2"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      少年精灵王
    </text>
    {/* 火焰金渐变主体填充 */}
    <text
      x="230"
      y="92"
      textAnchor="middle"
      fontSize="64"
      fontWeight="900"
      fill="url(#logoGoldGrad)"
      letterSpacing="2"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      少年精灵王
    </text>
    {/* 顶部锐利反光高光切边 */}
    <text
      x="230"
      y="90.5"
      textAnchor="middle"
      fontSize="64"
      fontWeight="900"
      fill="none"
      stroke="#FFFCE6"
      strokeWidth="1.2"
      strokeOpacity="0.65"
      letterSpacing="2"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      少年精灵王
    </text>

    {/* 顶部皇冠红白金三角精灵球徽章 */}
    <g transform="translate(206, 2)">
      <circle cx="24" cy="22" r="18" fill="#FAF8F5" stroke="#2D1107" strokeWidth="3.8" />
      <path d="M 6 22 A 18 18 0 0 1 42 22 Z" fill="#E52521" stroke="#2D1107" strokeWidth="3.8" />
      <ellipse cx="17" cy="13" rx="5.5" ry="2.8" transform="rotate(-24 17 13)" fill="rgba(255,255,255,0.62)" />
      <rect x="6" y="20" width="36" height="4.4" fill="#2D1107" />
      <polygon points="24,13 32,27 16,27" fill="#F9C94A" stroke="#2D1107" strokeWidth="2.6" strokeLinejoin="round" />
      <polygon points="24,17 28,24.5 20,24.5" fill="#FFF7C8" />
    </g>

    {/* 金属斜切副铭牌「趣丸岛物语」 */}
    <polygon
      points="146,112 314,112 302,136 134,136"
      fill="url(#logoSubPlate)"
      stroke="#1B0904"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <polygon
      points="148,114 311,114 300,134 137,134"
      fill="none"
      stroke="#F9C94A"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <text
      x="224"
      y="129"
      textAnchor="middle"
      fontSize="13.5"
      fontWeight="900"
      fill="#FFE89E"
      letterSpacing="4"
      style={{ fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' }}
    >
      趣丸岛物语
    </text>
  </svg>
);

/**
 * 1~5 品皇冠品质条（5 品 = 4 金冠 + 1 彩冠，原版五皇冠异色标志！）
 */
export const CrownGradeRow: React.FC<{ grade: 1 | 2 | 3 | 4 | 5; size?: number }> = ({ grade, size = 14 }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }} title={`${grade}品${grade === 5 ? ' · 稀有异色五皇冠' : ''}`}>
    {[1, 2, 3, 4, 5].map((i) => {
      const filled = i <= grade;
      const isRainbow = grade === 5 && i === 5;
      return (
        <svg key={i} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
          {isRainbow && (
            <defs>
              <linearGradient id="rainbowCrown" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FF5EC4" />
                <stop offset="50%" stopColor="#FFE14D" />
                <stop offset="100%" stopColor="#4CE8FF" />
              </linearGradient>
            </defs>
          )}
          <polygon
            points="2,16 3,6 7,10 10,3 13,10 17,6 18,16"
            fill={isRainbow ? 'url(#rainbowCrown)' : filled ? '#F9C94A' : '#3E2218'}
            stroke={filled ? '#4A2406' : '#61392B'}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    })}
  </span>
);

/**
 * 9 档星级徽章（青铜 / 白银 / 黄金 1~3 星）
 */
export const StarTierBadge: React.FC<{
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  label?: string;
  compact?: boolean;
}> = ({ metal, stars, label, compact }) => {
  const fill = metal === 'gold' ? '#F9C94A' : metal === 'silver' ? '#DCE6F2' : '#D98647';
  const border = metal === 'gold' ? '#8A5207' : metal === 'silver' ? '#4B5B6E' : '#6B3612';
  const text = metal === 'gold' ? '#FFE89E' : metal === 'silver' ? '#E6EFFA' : '#F4BA8B';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 2 : 4,
        padding: compact ? '1px 5px' : '2px 8px',
        background: '#1C0A06',
        border: `1.5px solid ${fill}`,
        borderRadius: 6,
        fontSize: compact ? 11 : 12,
        fontWeight: 700,
        color: text,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ display: 'inline-flex', gap: 1 }}>
        {[1, 2, 3].map((i) => (
          <svg key={i} width={compact ? 10 : 12} height={compact ? 10 : 12} viewBox="0 0 20 20" aria-hidden="true">
            <polygon
              points="10,2 12.6,7.4 18.5,8.2 14.2,12.3 15.2,18.2 10,15.4 4.8,18.2 5.8,12.3 1.5,8.2 7.4,7.4"
              fill={i <= stars ? fill : '#3A231B'}
              stroke={border}
              strokeWidth="1.3"
            />
          </svg>
        ))}
      </span>
      {!compact && label && <span>{label}</span>}
    </span>
  );
};

/**
 * 经典 2013 图鉴 6 维金色发光雷达图 (HP / 特攻 / 特防 / 速度 / 防御 / 攻击)
 */
export const StatRadarChart: React.FC<{
  ratios: { hp: number; atk: number; def: number; spatk: number; spdef: number; spd: number };
  values?: { hp: number; atk: number; def: number; spatk: number; spdef: number; spd: number };
  size?: number;
}> = ({ ratios, values, size = 216 }) => {
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.31;
  // Exact clockwise order from 2013 Pokedex screenshot: top=HP, top-right=特攻, bot-right=特防, bot=速度, bot-left=防御, top-left=攻击
  const axes: { key: keyof typeof ratios; label: string; angle: number }[] = [
    { key: 'hp', label: 'HP', angle: -90 },
    { key: 'spatk', label: '特攻', angle: -30 },
    { key: 'spdef', label: '特防', angle: 30 },
    { key: 'spd', label: '速度', angle: 90 },
    { key: 'def', label: '防御', angle: 150 },
    { key: 'atk', label: '攻击', angle: 210 },
  ];
  const pt = (deg: number, scale: number) => {
    const rad = (deg * Math.PI) / 180;
    return [cx + Math.cos(rad) * r * scale, cy + Math.sin(rad) * r * scale] as const;
  };
  const hexPath = (scale: number) => axes.map((a) => pt(a.angle, scale).join(',')).join(' ');
  const dataPath = axes
    .map((a) => pt(a.angle, Math.max(0.14, Math.min(1, ratios[a.key] ?? 0.5))).join(','))
    .join(' ');

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', margin: '0 auto' }}>
      <defs>
        <radialGradient id="radarFill" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#60B8FF" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#1255A6" stopOpacity="0.65" />
        </radialGradient>
      </defs>
      {[0.33, 0.66, 1].map((s, idx) => (
        <polygon
          key={s}
          points={hexPath(s)}
          fill={idx === 2 ? 'rgba(24, 9, 4, 0.55)' : 'none'}
          stroke={idx === 2 ? '#F9C94A' : 'rgba(249, 201, 74, 0.34)'}
          strokeWidth={idx === 2 ? 2.2 : 1}
        />
      ))}
      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return <line key={a.key} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(249, 201, 74, 0.45)" strokeWidth="1.2" />;
      })}
      <polygon points={dataPath} fill="url(#radarFill)" stroke="#7CE3FF" strokeWidth="2" strokeLinejoin="round" />
      {axes.map((a) => {
        const [dx, dy] = pt(a.angle, Math.max(0.14, Math.min(1, ratios[a.key] ?? 0.5)));
        const [lx, ly] = pt(a.angle, 1.36);
        const val = values ? values[a.key] : undefined;
        return (
          <g key={a.key}>
            <circle cx={dx} cy={dy} r="3" fill="#CFF4FF" stroke="#0C4A6E" strokeWidth="1" />
            <rect x={lx - 22} y={ly - 11} width={44} height={val !== undefined ? 28 : 19} rx={4} fill="#36160B" stroke="#D98A1A" strokeWidth="1.2" />
            <text x={lx} y={ly + 2} textAnchor="middle" fontSize="11" fontWeight="700" fill="#FFE699">
              {a.label}
            </text>
            {val !== undefined && (
              <text x={lx} y={ly + 14} textAnchor="middle" fontSize="10" fontWeight="700" fill="#7CE3FF">
                {val}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

/**
 * 战斗顶栏中央天气图标
 */
export const WeatherBadge: React.FC<{ weather: string; size?: number }> = ({ weather, size = 34 }) => {
  const map: Record<string, { label: string; bg: string; icon: React.ReactNode }> = {
    sunny: { label: '晴朗', bg: '#F59E0B', icon: <Sun size={18} color="#FFFBEB" /> },
    clear: { label: '微风', bg: '#38BDF8', icon: <Sun size={18} color="#FFFBEB" /> },
    rain: { label: '雨天', bg: '#2563EB', icon: <CloudRain size={18} color="#EFF6FF" /> },
    snow: { label: '飘雪', bg: '#06B6D4', icon: <Snowflake size={18} color="#ECFEFF" /> },
    moon: { label: '夜月', bg: '#6366F1', icon: <Moon size={18} color="#FEF08A" /> },
    sand: { label: '沙暴', bg: '#B45309', icon: <Wind size={18} color="#FEF3C7" /> },
  };
  const info = map[weather] ?? map.clear;
  return (
    <div
      title={`当前天气：${info.label}`}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: `radial-gradient(circle at 35% 30%, ${info.bg}, #1C0D08)`,
        border: '2px solid var(--gold-bright)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 2px 8px rgba(0,0,0,0.55)',
        flexShrink: 0,
      }}
    >
      {info.icon}
    </div>
  );
};
