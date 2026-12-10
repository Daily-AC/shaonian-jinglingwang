import React from 'react';
import type { ElementType, SkillVfxType } from '../../data/types.ts';

/**
 * 9 Distinct 2013 Flash HD Anime Elemental VFX Families (+ 3 support families):
 *  1. fire         - Fire ember burst & flame ring
 *  2. water        - Water splash / wave arcs
 *  3. grass        - Swirling leaf blades
 *  4. electric     - Jagged lightning bolts
 *  5. ice          - Crystalline shards
 *  6. dragon_dark  - Purple-gold shockwave vortex
 *  7. rock_ground  - Jagged impact cracks & stone fragments
 *  8. light_holy   - Radiant sun-cross beams
 *  9. normal       - Crisp manga speed-star impact
 */
export type ElementalVfxFamily =
  | 'fire'
  | 'water'
  | 'grass'
  | 'electric'
  | 'ice'
  | 'dragon_dark'
  | 'rock_ground'
  | 'light_holy'
  | 'normal'
  | 'heal'
  | 'buff'
  | 'shield';

export function resolveElementalVfxFamily(
  vfxKind?: SkillVfxType | null,
  elementType?: ElementType | null,
): ElementalVfxFamily {
  if (vfxKind === 'heal') return 'heal';
  if (vfxKind === 'shield') return 'shield';
  if (vfxKind === 'buff') return 'buff';

  if (elementType) {
    switch (elementType) {
      case '火':
        return 'fire';
      case '水':
        return 'water';
      case '草':
      case '虫':
        return 'grass';
      case '电':
        return 'electric';
      case '冰':
        return 'ice';
      case '龙':
      case '恶':
      case '鬼':
      case '毒':
        return 'dragon_dark';
      case '地':
      case '钢':
        return 'rock_ground';
      case '圣':
      case '超':
        return 'light_holy';
      case '普':
      case '斗':
      case '飞':
        return 'normal';
    }
  }

  switch (vfxKind) {
    case 'flame':
      return 'fire';
    case 'water':
      return 'water';
    case 'leaf':
    case 'bug':
      return 'grass';
    case 'bolt':
      return 'electric';
    case 'ice':
      return 'ice';
    case 'dragon':
    case 'shadow':
    case 'toxic':
      return 'dragon_dark';
    case 'rock':
    case 'steel':
      return 'rock_ground';
    case 'holy':
    case 'psychic':
      return 'light_holy';
    default:
      return 'normal';
  }
}

function starPolygon(cx: number, cy: number, n: number, rOut: number, rIn: number, phase = 0): string {
  return Array.from({ length: n * 2 })
    .map((_, i) => {
      const a = (i * Math.PI) / n + phase;
      const r = i % 2 === 0 ? rOut : rIn;
      return `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
    })
    .join(' ');
}

export interface ElementalVfxBurstProps {
  id: number | string;
  family: ElementalVfxFamily;
  x: number;
  y: number;
  color: string;
  accent: string;
  isCrit?: boolean;
  size?: number;
}

export const ElementalVfxBurst: React.FC<ElementalVfxBurstProps> = ({
  id,
  family,
  x,
  y,
  color,
  accent,
  isCrit = false,
  size = 360,
}) => {
  const half = size / 2;
  const uid = `bf13vfx_${id}`;

  return (
    <svg
      key={id}
      className="bf13-vfx-burst"
      data-vfx-family={family}
      width={size}
      height={size}
      viewBox="0 0 360 360"
      aria-hidden="true"
      style={{
        left: x - half,
        top: y - half,
      }}
    >
      <defs>
        <radialGradient id={`${uid}_core`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
          <stop offset="42%" stopColor={accent} stopOpacity="0.82" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* ==================== 1. FIRE: Ember Burst & Blazing Flame Ring ==================== */}
      {family === 'fire' && (
        <>
          <circle cx="180" cy="180" r="142" fill={`url(#${uid}_core)`} opacity="0.65" />
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="126" fill="none" stroke="#FF5A14" strokeWidth="14" opacity="0.85" />
            <circle cx="180" cy="180" r="110" fill="none" stroke="#FFE156" strokeWidth="5" />
          </g>
          <g className="bf13-vfx-spin-group">
            {Array.from({ length: 8 }).map((_, i) => {
              const deg = i * 45;
              return (
                <path
                  key={i}
                  transform={`rotate(${deg} 180 180)`}
                  d="M180 42 C202 82 208 118 180 144 C156 118 160 80 180 42 Z"
                  fill={i % 2 === 0 ? '#FF6B1A' : '#FFB800'}
                  stroke="#3A0B02"
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                />
              );
            })}
          </g>
          <polygon
            points={starPolygon(180, 180, 7, 74, 34, 0.2)}
            fill="#FFF7B2"
            stroke="#DC2626"
            strokeWidth="3.5"
          />
          {Array.from({ length: 10 }).map((_, i) => {
            const a = (i * Math.PI) / 5 + 0.15;
            const dist = i % 2 === 0 ? 148 : 122;
            return (
              <circle
                key={i}
                cx={180 + Math.cos(a) * dist}
                cy={180 + Math.sin(a) * dist}
                r={i % 2 === 0 ? 8.5 : 5.5}
                fill={i % 3 === 0 ? '#FFFBE0' : '#FF8A1E'}
                stroke="#3A0B02"
                strokeWidth="2"
              />
            );
          })}
        </>
      )}

      {/* ==================== 2. WATER: Crashing Splash & Twin Wave Arcs ==================== */}
      {family === 'water' && (
        <>
          <circle cx="180" cy="180" r="134" fill={`url(#${uid}_core)`} opacity="0.58" />
          <g className="bf13-vfx-ring-group">
            <ellipse cx="180" cy="186" rx="134" ry="86" fill="none" stroke="#38BDF8" strokeWidth="10" opacity="0.88" />
            <ellipse cx="180" cy="186" rx="96" ry="58" fill="none" stroke="#E0F7FF" strokeWidth="4.5" />
          </g>
          <path
            d="M46 218 C64 114 146 66 248 92 C200 108 172 138 164 180 C122 162 84 180 46 218 Z"
            fill="#0EA5E9"
            stroke="#062847"
            strokeWidth="3.8"
            strokeLinejoin="round"
          />
          <path
            d="M314 152 C296 254 214 294 118 266 C164 252 192 222 200 184 C242 200 280 184 314 152 Z"
            fill="#38BDF8"
            stroke="#062847"
            strokeWidth="3.8"
            strokeLinejoin="round"
          />
          <circle cx="180" cy="180" r="34" fill="#E0F9FF" stroke="#0284C7" strokeWidth="4" />
          {Array.from({ length: 10 }).map((_, i) => {
            const a = (i * Math.PI) / 5;
            const d = i % 2 === 0 ? 142 : 114;
            const px = 180 + Math.cos(a) * d;
            const py = 180 + Math.sin(a) * d;
            return (
              <path
                key={i}
                transform={`translate(${px},${py}) rotate(${(a * 180) / Math.PI + 90})`}
                d="M0 -12 C6 -2 7 6 0 11 C-7 6 -6 -2 0 -12 Z"
                fill={i % 2 === 0 ? '#BAE6FD' : '#FFFFFF'}
                stroke="#0369A1"
                strokeWidth="2"
              />
            );
          })}
        </>
      )}

      {/* ==================== 3. GRASS: Swirling Razor Leaf Blades ==================== */}
      {family === 'grass' && (
        <>
          <circle cx="180" cy="180" r="134" fill={`url(#${uid}_core)`} opacity="0.54" />
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="118" fill="none" stroke="#4ADE80" strokeWidth="9" opacity="0.82" />
            <circle cx="180" cy="180" r="82" fill="none" stroke="#D9F99D" strokeWidth="4" />
          </g>
          <g className="bf13-vfx-spin-group">
            {Array.from({ length: 8 }).map((_, i) => {
              const deg = i * 45;
              return (
                <g key={i} transform={`rotate(${deg} 180 180)`}>
                  <path
                    d="M180 42 C206 72 204 114 180 132 C156 114 154 72 180 42 Z"
                    fill={i % 2 === 0 ? '#22C55E' : '#84CC16'}
                    stroke="#0A3314"
                    strokeWidth="3.2"
                    strokeLinejoin="round"
                  />
                  <line x1="180" y1="54" x2="180" y2="122" stroke="#ECFCCB" strokeWidth="2.4" strokeLinecap="round" />
                </g>
              );
            })}
          </g>
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i * Math.PI) / 4 + 0.35;
            return (
              <circle
                key={i}
                cx={180 + Math.cos(a) * 144}
                cy={180 + Math.sin(a) * 144}
                r={6.5}
                fill="#FEF08A"
                stroke="#14532D"
                strokeWidth="2"
              />
            );
          })}
        </>
      )}

      {/* ==================== 4. ELECTRIC: Jagged High-Voltage Lightning Bolts ==================== */}
      {family === 'electric' && (
        <>
          <circle cx="180" cy="180" r="132" fill={`url(#${uid}_core)`} opacity="0.72" />
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="122" fill="none" stroke="#FACC15" strokeWidth="8" opacity="0.9" />
          </g>
          <g className="bf13-vfx-bolt-group">
            <polyline
              points="234,26 168,128 214,132 132,238 164,174 116,172 210,48"
              fill="#FFE84A"
              stroke="#1E0B03"
              strokeWidth="4.5"
              strokeLinejoin="round"
            />
            <polyline
              points="74,98 148,142 128,166 208,186"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points="290,108 212,160 236,184 156,232"
              fill="none"
              stroke="#FEF08A"
              strokeWidth="7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points="214,40 162,134 198,138 144,224"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          {Array.from({ length: 6 }).map((_, i) => {
            const a = (i * Math.PI) / 3 + 0.25;
            const x1 = 180 + Math.cos(a) * 102;
            const y1 = 180 + Math.sin(a) * 102;
            const x2 = 180 + Math.cos(a) * 150;
            const y2 = 180 + Math.sin(a) * 150;
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={i % 2 === 0 ? '#FFFFFF' : '#FDE047'}
                strokeWidth="4.5"
                strokeLinecap="round"
              />
            );
          })}
        </>
      )}

      {/* ==================== 5. ICE: Faceted Crystalline Shards & Frost Prism ==================== */}
      {family === 'ice' && (
        <>
          <circle cx="180" cy="180" r="136" fill={`url(#${uid}_core)`} opacity="0.62" />
          <g className="bf13-vfx-ring-group">
            <polygon
              points={starPolygon(180, 180, 6, 134, 96, 0)}
              fill="rgba(165, 243, 252, 0.28)"
              stroke="#ECFEFF"
              strokeWidth="5"
              strokeLinejoin="round"
            />
          </g>
          {Array.from({ length: 6 }).map((_, i) => {
            const deg = i * 60;
            return (
              <g key={i} transform={`rotate(${deg} 180 180)`}>
                <polygon
                  points="180,32 199,106 180,152 161,106"
                  fill={i % 2 === 0 ? '#67E8F9' : '#CFFAFE'}
                  stroke="#0C4A6E"
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                />
                <polygon points="180,44 190,104 180,140" fill="#FFFFFF" opacity="0.68" />
              </g>
            );
          })}
          <polygon
            points={starPolygon(180, 180, 6, 54, 28, Math.PI / 6)}
            fill="#FFFFFF"
            stroke="#0891B2"
            strokeWidth="3.2"
          />
        </>
      )}

      {/* ==================== 6. DRAGON / DARK: Purple-Gold Shockwave Vortex ==================== */}
      {family === 'dragon_dark' && (
        <>
          <circle cx="180" cy="180" r="144" fill={`url(#${uid}_core)`} opacity="0.68" />
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="130" fill="none" stroke="#9333EA" strokeWidth="12" opacity="0.88" />
            <circle cx="180" cy="180" r="102" fill="none" stroke="#FACC15" strokeWidth="5.5" />
          </g>
          <g className="bf13-vfx-spin-group">
            {Array.from({ length: 6 }).map((_, i) => (
              <path
                key={i}
                transform={`rotate(${i * 60} 180 180)`}
                d="M180 180 C214 134 252 104 300 94 C258 134 234 166 218 206 Z"
                fill={i % 2 === 0 ? '#6D28D9' : '#1E1B4B'}
                stroke="#FDE047"
                strokeWidth="3.2"
                strokeLinejoin="round"
              />
            ))}
          </g>
          <polygon
            points={starPolygon(180, 180, 8, 72, 30, 0.2)}
            fill="#FDE047"
            stroke="#2E1065"
            strokeWidth="3.6"
          />
          <circle cx="180" cy="180" r="24" fill="#FFFDF5" />
        </>
      )}

      {/* ==================== 7. ROCK / GROUND: Seismic Jagged Impact Cracks ==================== */}
      {family === 'rock_ground' && (
        <>
          <circle cx="180" cy="180" r="134" fill={`url(#${uid}_core)`} opacity="0.54" />
          <g className="bf13-vfx-ring-group">
            <ellipse cx="180" cy="196" rx="140" ry="62" fill="none" stroke="#F59E0B" strokeWidth="9" opacity="0.84" />
          </g>
          {/* Jagged fissure star cracks */}
          <path
            d="M180 180 L96 84 L126 138 L46 164 L118 190 L76 268 L162 214 L188 302 L206 218 L294 260 L236 184 L318 148 L228 132 L264 62 L192 126 Z"
            fill="#B45309"
            fillOpacity="0.84"
            stroke="#1E0B03"
            strokeWidth="4.2"
            strokeLinejoin="round"
          />
          <path
            d="M180 180 L118 108 M180 180 L76 172 M180 180 L108 248 M180 180 L256 244 M180 180 L286 158 M180 180 L236 92"
            stroke="#FDE68A"
            strokeWidth="5"
            strokeLinecap="round"
          />
          {/* Flying boulder shards */}
          {[
            '64,98 86,86 92,112 68,120',
            '278,84 304,96 290,120 268,108',
            '268,248 298,256 284,282 258,270',
            '70,240 94,250 80,276 56,262',
          ].map((pts, i) => (
            <polygon
              key={i}
              points={pts}
              fill={i % 2 === 0 ? '#D97706' : '#92400E'}
              stroke="#1E0B03"
              strokeWidth="3.2"
              strokeLinejoin="round"
            />
          ))}
        </>
      )}

      {/* ==================== 8. LIGHT / HOLY: Radiant Sun-Cross Beams ==================== */}
      {family === 'light_holy' && (
        <>
          <circle cx="180" cy="180" r="144" fill={`url(#${uid}_core)`} opacity="0.78" />
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="118" fill="none" stroke="#FFF9C4" strokeWidth="8" />
            <circle cx="180" cy="180" r="88" fill="none" stroke="#F59E0B" strokeWidth="4.5" />
          </g>
          {/* 4-axis Radiant Sun-Cross Spears */}
          <polygon
            points="180,14 202,158 346,180 202,202 180,346 158,202 14,180 158,158"
            fill="#FFFDF0"
            stroke="#D97706"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <polygon
            points="72,72 188,162 288,288 172,198"
            fill="#FFE875"
            opacity="0.86"
          />
          <polygon
            points="288,72 198,188 72,288 162,172"
            fill="#FFE875"
            opacity="0.86"
          />
          <circle cx="180" cy="180" r="38" fill="#FFFFFF" stroke="#F59E0B" strokeWidth="3.5" />
        </>
      )}

      {/* ==================== 9. NORMAL: Crisp Manga Speed-Star Impact ==================== */}
      {family === 'normal' && (
        <>
          <g className="bf13-vfx-ring-group">
            <circle cx="180" cy="180" r="126" fill="none" stroke="#FFFDF5" strokeWidth="7" opacity="0.92" />
          </g>
          <polygon
            points={starPolygon(180, 180, 10, isCrit ? 156 : 142, 54, 0.12)}
            fill={color}
            fillOpacity="0.9"
            stroke="#1E0B03"
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <polygon
            points={starPolygon(180, 180, 8, 92, 34, 0.34)}
            fill="#FFFDF2"
            stroke="#1E0B03"
            strokeWidth="2.8"
          />
          {/* Razor manga speed-slash streaks */}
          <path d="M 64 88 L 296 272" stroke="#FFFFFF" strokeWidth="14" strokeLinecap="round" />
          <path d="M 64 88 L 296 272" stroke="#1E0B03" strokeWidth="3.5" strokeLinecap="round" opacity="0.5" />
          <path d="M 106 58 L 308 220" stroke={accent} strokeWidth="7" strokeLinecap="round" />
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i * Math.PI) / 4 + 0.25;
            return (
              <line
                key={i}
                x1={180 + Math.cos(a) * 116}
                y1={180 + Math.sin(a) * 116}
                x2={180 + Math.cos(a) * 158}
                y2={180 + Math.sin(a) * 158}
                stroke="#FFFDF5"
                strokeWidth={i % 2 === 0 ? 5 : 3}
                strokeLinecap="round"
              />
            );
          })}
        </>
      )}

      {/* ==================== SUPPORT: HEAL / BUFF / SHIELD ==================== */}
      {(family === 'heal' || family === 'buff' || family === 'shield') && (
        <>
          <ellipse
            cx="180"
            cy="242"
            rx="124"
            ry="32"
            fill={accent}
            opacity="0.46"
            stroke={color}
            strokeWidth="4.5"
          />
          {family === 'shield' ? (
            <polygon
              points="180,52 276,104 276,222 180,276 84,222 84,104"
              fill={accent}
              fillOpacity="0.32"
              stroke="#FFFBE0"
              strokeWidth="6.5"
            />
          ) : (
            Array.from({ length: 8 }).map((_, i) => {
              const px = 88 + i * 26;
              const py = 232 - ((i * 44) % 138);
              return family === 'heal' ? (
                <path
                  key={i}
                  d={`M ${px} ${py - 13} V ${py + 13} M ${px - 13} ${py} H ${px + 13}`}
                  stroke={i % 2 === 0 ? '#7CFF80' : '#FFFFFF'}
                  strokeWidth="5.5"
                  strokeLinecap="round"
                />
              ) : (
                <polygon
                  key={i}
                  points={`${px},${py - 18} ${px + 13},${py + 4} ${px + 5.5},${py + 4} ${px + 5.5},${py + 18} ${px - 5.5},${py + 18} ${px - 5.5},${py + 4} ${px - 13},${py + 4}`}
                  fill={i % 2 === 0 ? '#FFE866' : accent}
                  stroke="#1E0B03"
                  strokeWidth="1.8"
                />
              );
            })
          )}
        </>
      )}
    </svg>
  );
};
