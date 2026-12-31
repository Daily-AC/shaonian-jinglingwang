import React, { useEffect, useId, useRef, useState } from 'react';
import {
  EVENT_HURT_SPRITE_IDS,
  EVENT_SHINY_HURT_SPRITE_IDS,
} from '../data/eventSpecies.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { audio } from '../engine/audio.ts';
import { HandPaintedIcon, type HandPaintedIconName } from './Icons.tsx';

/** 全部 30 枚 2013–2014 Flash 厚描边高光手绘真透明 UI 图标 */
export const UI_ICONS = {
  compass: './assets/ui/icon_compass.png',
  guide: './assets/ui/icon_guide.png',
  home: './assets/ui/icon_home.png',
  manor: './assets/ui/icon_manor.png',
  costume: './assets/ui/icon_costume.png',
  party: './assets/ui/icon_party.png',
  bag: './assets/ui/icon_bag.png',
  pokedex: './assets/ui/icon_pokedex.png',
  shop: './assets/ui/icon_shop.png',
  challenge: './assets/ui/icon_challenge.png',
  quiz: './assets/ui/icon_quiz.png',
  goal: './assets/ui/icon_goal.png',
  signin: './assets/ui/icon_signin.png',
  thermo: './assets/ui/icon_thermo.png',
  wheel: './assets/ui/icon_wheel.png',
  egg: './assets/ui/icon_egg.png',
  heal: './assets/ui/icon_heal.png',
  heli: './assets/ui/icon_heli.png',
  battlePotion: './assets/ui/icon_battle_potion.png',
  summon: './assets/ui/icon_summon.png',
  times: './assets/ui/icon_times.png',
  feast: './assets/ui/icon_feast.png',
  ivHeart: './assets/ui/hud_iv_heart.png',
  natureHeart: './assets/ui/hud_nature_heart.png',
  constellation: './assets/ui/hud_constellation.png',
  mailbox: './assets/ui/hud_mailbox.png',
  blessingStar: './assets/ui/hud_blessing_star.png',
  decoBlocks: './assets/ui/hud_deco_blocks.png',
  gearBronze: './assets/ui/hud_gear_bronze.png',
  chatSmile: './assets/ui/hud_chat_smile.png',
  megaBadge: './assets/ui/party_badge_mega.png',
} as const;

export type UiIconKey = keyof typeof UI_ICONS;

/** 全部 25 枚 2013–2014 道具手绘真透明 PNG 图标单一真源 */
export const ITEM_ICONS: Record<string, string> = {
  // Existing 17 core items
  ball_normal: './assets/items/ball_normal.png',
  ball_great: './assets/items/ball_great.png',
  ball_ultra: './assets/items/ball_ultra.png',
  ball_master: './assets/items/ball_master.png',
  potion_small: './assets/items/potion_small.png',
  potion_mid: './assets/items/potion_mid.png',
  potion_high: './assets/items/potion_high.png',
  pp_elixir: './assets/items/pp_elixir.png',
  status_cure: './assets/items/status_cure.png',
  donut_small: './assets/items/donut_small.png',
  donut_mid: './assets/items/donut_mid.png',
  donut_large: './assets/items/donut_large.png',
  quality_capsule: './assets/items/quality_capsule.png',
  nature_tonic: './assets/items/nature_tonic.png',
  mega_core: './assets/items/mega_core.png',
  iv_stone: './assets/items/iv_stone.png',
  ev_fruit: './assets/items/ev_fruit.png',
  // New 8 V3 items
  hotspring_egg_red: './assets/items/hotspring_egg_red.png',
  hotspring_egg_white: './assets/items/hotspring_egg_white.png',
  ev_reset_tonic: './assets/items/ev_reset_tonic.png',
  restore_card: './assets/items/restore_card.png',
  dish_levelup: './assets/items/dish_levelup.png',
  egg_silver: './assets/items/egg_silver.png',
  egg_gold: './assets/items/egg_gold.png',
  dragon_orb: './assets/items/dragon_orb.png',
};

/** 2013–2014 四大材质家族弹窗变体 */
export type ModalVariant = 'crimson' | 'blue_steel' | 'wood_spring' | 'parchment' | 'plaid';

/** 拥有独立重绘残血低伏立绘 (<id>_hurt.png) 的 18 只核心精灵 */
export const HURT_SPRITE_IDS = new Set<string>([
  'youyalu', 'nenyelu', 'huaguanlu', 'caojingshou',
  'huoxintu', 'huoweitu', 'huobaotu', 'yanjingtu',
  'boboxiong', 'bonaxiong', 'liebowang', 'shuijingxiong',
  'xiaoshun', 'kelebing', 'mandouxiongmao', 'feifeiwang',
  'xialulu', 'liehunshou',
]);

/** 拥有独立异色残血立绘 (<id>_shiny_hurt.png) 的精灵 */
export const SHINY_HURT_SPRITE_IDS = new Set<string>(['huobaotu']);

/** 10 套全身真正换装立绘映射 */
export const COSTUME_SPRITE_MAP: Record<string, { boy: string; girl: string }> = {
  cute_duck: { boy: './assets/npcs/costumes/boy_duck.png', girl: './assets/npcs/costumes/girl_duck.png' },
  cool_guy: { boy: './assets/npcs/costumes/boy_cool.png', girl: './assets/npcs/costumes/girl_cool.png' },
  sprite_knight: { boy: './assets/npcs/costumes/boy_knight.png', girl: './assets/npcs/costumes/girl_knight.png' },
  ice_penguin: { boy: './assets/npcs/costumes/boy_penguin.png', girl: './assets/npcs/costumes/girl_penguin.png' },
  king_crown: { boy: './assets/npcs/costumes/boy_king.png', girl: './assets/npcs/costumes/girl_king.png' },
  duck: { boy: './assets/npcs/costumes/boy_duck.png', girl: './assets/npcs/costumes/girl_duck.png' },
  cool: { boy: './assets/npcs/costumes/boy_cool.png', girl: './assets/npcs/costumes/girl_cool.png' },
  knight: { boy: './assets/npcs/costumes/boy_knight.png', girl: './assets/npcs/costumes/girl_knight.png' },
  penguin: { boy: './assets/npcs/costumes/boy_penguin.png', girl: './assets/npcs/costumes/girl_penguin.png' },
  king: { boy: './assets/npcs/costumes/boy_king.png', girl: './assets/npcs/costumes/girl_king.png' },
};

/** 按服装 ID 与性别返回真实全身换装立绘路径；未穿特殊套装时统一返回 2013 原版风 V2 男女主立绘 */
export function resolveHeroCostumeSprite(
  gender: 'boy' | 'girl',
  costumeId?: string | null,
): string {
  if (costumeId) {
    const exact = COSTUME_SPRITE_MAP[costumeId];
    if (exact) return exact[gender];
    const lower = costumeId.toLowerCase();
    if (lower.includes('duck') || lower.includes('ya')) return COSTUME_SPRITE_MAP.duck[gender];
    if (lower.includes('cool') || lower.includes('street') || lower.includes('shuai')) return COSTUME_SPRITE_MAP.cool[gender];
    if (lower.includes('knight') || lower.includes('qishi') || lower.includes('dragon')) return COSTUME_SPRITE_MAP.knight[gender];
    if (lower.includes('penguin') || lower.includes('snow') || lower.includes('ice')) return COSTUME_SPRITE_MAP.penguin[gender];
    if (lower.includes('king') || lower.includes('champ') || lower.includes('crown')) return COSTUME_SPRITE_MAP.king[gender];
  }
  return gender === 'girl'
    ? './assets/v2/onboarding/trainer_girl_v2.png'
    : './assets/v2/onboarding/trainer_boy_v2.png';
}

/** 2013 原版风 V2 四向斜走多帧精灵路径（统一朝右，向左时水平镜像；背面缺 b_step2 时平滑复用 b_step1 零 404） */
export function resolveHeroWalkFrame(
  gender: 'boy' | 'girl',
  dirY: 'f' | 'b',
  frame: 'idle' | 'step1' | 'step2',
): string {
  const mappedFrame: 'idle' | 'step1' | 'step2' =
    dirY === 'b' && frame === 'step2' ? 'step1' : frame;
  return `./assets/v2/overworld/hero_${gender}_v2_${dirY}_${mappedFrame}.png`;
}

/** 背面 b_step2 复用 b_step1 时水平镜像翻转，形成自然左右交替迈步步态 */
export function shouldMirrorHeroWalkFrame(
  dirY: 'f' | 'b',
  frame: 'idle' | 'step1' | 'step2',
): boolean {
  return dirY === 'b' && frame === 'step2';
}

/** 统一返回精灵显示图（支持真实独立残血立绘与异色图） */
export function resolveBattleSpriteImg(
  speciesId: string,
  baseImage: string,
  isShiny: boolean,
  shinyImage: string | undefined,
  isLowHp: boolean,
): { src: string; hasCustomHurt: boolean; useShinyFilter: boolean } {
  if (isLowHp) {
    if (isShiny && (SHINY_HURT_SPRITE_IDS.has(speciesId) || EVENT_SHINY_HURT_SPRITE_IDS.has(speciesId))) {
      return {
        src: `./assets/sprites/${speciesId}_shiny_hurt.png`,
        hasCustomHurt: true,
        useShinyFilter: false,
      };
    }
    if (HURT_SPRITE_IDS.has(speciesId) || EVENT_HURT_SPRITE_IDS.has(speciesId)) {
      return {
        src: `./assets/sprites/${speciesId}_hurt.png`,
        hasCustomHurt: true,
        useShinyFilter: isShiny,
      };
    }
  }
  if (isShiny && shinyImage) {
    return { src: shinyImage, hasCustomHurt: false, useShinyFilter: false };
  }
  return { src: baseImage, hasCustomHurt: false, useShinyFilter: isShiny && !shinyImage };
}

/** 内联厚描边卡通 SVG 兜底（仅在 PNG 尚未生成或加载失败时触发，绝不出现裂图！） */
const ItemFallbackSvg: React.FC<{
  itemId: string;
  size: number;
  className?: string;
  style?: React.CSSProperties;
  alt?: string;
}> = ({ itemId, size, className, style, alt }) => {
  const commonProps = {
    width: size,
    height: size,
    viewBox: '0 0 48 48',
    className,
    style: { width: size, height: size, flexShrink: 0, ...style },
    role: alt ? 'img' : undefined,
    'aria-label': alt || undefined,
    'aria-hidden': alt ? undefined : true,
  } as const;

  if (itemId.startsWith('ball_')) {
    const topFill =
      itemId === 'ball_master'
        ? '#8B3DFF'
        : itemId === 'ball_ultra'
          ? '#302A28'
          : itemId === 'ball_great'
            ? '#2272E8'
            : '#E52521';
    const accent = itemId === 'ball_ultra' ? '#FFD34F' : itemId === 'ball_master' ? '#FF7CE5' : '#FFFFFF';
    return (
      <svg {...commonProps}>
        <circle cx="24" cy="24" r="19" fill="#FAF8F5" stroke="#1B0904" strokeWidth="3.2" />
        <path d="M5 24A19 19 0 0 1 43 24Z" fill={topFill} stroke="#1B0904" strokeWidth="3.2" />
        {itemId !== 'ball_normal' && (
          <path d="M12 11L17 17M36 11L31 17" stroke={accent} strokeWidth="3" strokeLinecap="round" />
        )}
        <rect x="5" y="21.5" width="38" height="5" fill="#1E110B" />
        <polygon points="24,15 31.5,28.5 16.5,28.5" fill="#FFD34F" stroke="#1B0904" strokeWidth="2.4" strokeLinejoin="round" />
        <circle cx="15" cy="14" r="3" fill="#FFFFFF" opacity="0.65" />
      </svg>
    );
  }

  if (
    itemId.startsWith('potion_') ||
    itemId === 'pp_elixir' ||
    itemId === 'status_cure' ||
    itemId === 'nature_tonic' ||
    itemId === 'ev_reset_tonic'
  ) {
    const liquid =
      itemId === 'potion_small'
        ? '#58F048'
        : itemId === 'potion_mid'
          ? '#22CC52'
          : itemId === 'potion_high'
            ? '#10E8B8'
            : itemId === 'pp_elixir'
              ? '#38B8FF'
              : itemId === 'status_cure'
                ? '#20E0D0'
                : itemId === 'ev_reset_tonic'
                  ? '#FFB836'
                  : '#A855F7';
    return (
      <svg {...commonProps}>
        <g transform="rotate(-18 24 24)">
          <rect x="19" y="6" width="10" height="6" rx="2" fill="#2A1B14" stroke="#1B0904" strokeWidth="2.6" />
          <rect x="18" y="12" width="12" height="5" rx="1.5" fill="#E8F8FF" stroke="#1B0904" strokeWidth="2.6" />
          <path
            d="M18 17L11 26C9.5 28 9.5 31 10 35C10.8 39 14.5 41 24 41C33.5 41 37.2 39 38 35C38.5 31 38.5 28 37 26L30 17Z"
            fill="#E6FAFF"
            stroke="#1B0904"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path
            d="M12.5 27.5C16 26 20 29 24 27.5C28 26 32 28.5 35.5 27.5L36.2 34.5C35.8 37.5 32.5 39 24 39C15.5 39 12.2 37.5 11.8 34.5Z"
            fill={liquid}
          />
          <ellipse cx="17.5" cy="24" rx="2.5" ry="5" fill="#FFFFFF" opacity="0.72" />
        </g>
      </svg>
    );
  }

  if (itemId.startsWith('donut_')) {
    const glaze = itemId === 'donut_large' ? '#E11D74' : itemId === 'donut_mid' ? '#F472B6' : '#FF9FD2';
    return (
      <svg {...commonProps}>
        <circle cx="24" cy="25" r="17" fill="#E5A254" stroke="#1B0904" strokeWidth="3.2" />
        <path
          d="M8 22C9 12 16 8 24 8C32 8 39 12 40 22C37 25 34 21 31 24C28 27 25 23 22 26C19 28 16 23 13 26C10 27 8 24 8 22Z"
          fill={glaze}
          stroke="#1B0904"
          strokeWidth="2.2"
        />
        <circle cx="24" cy="25" r="6" fill="#FCE3A6" stroke="#1B0904" strokeWidth="2.8" />
        <line x1="16" y1="14" x2="19" y2="16" stroke="#FFF799" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="29" y1="13" x2="32" y2="15" stroke="#66E6FF" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="23" y1="11" x2="25" y2="13" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }

  if (itemId.includes('egg')) {
    const body =
      itemId === 'hotspring_egg_red'
        ? '#FF5C4D'
        : itemId === 'egg_gold'
          ? '#FFD34F'
          : itemId === 'egg_silver'
            ? '#DCE6F2'
            : '#FFF9EC';
    const spot =
      itemId === 'hotspring_egg_red'
        ? '#FFE08A'
        : itemId === 'egg_gold'
          ? '#FFF8CC'
          : itemId === 'egg_silver'
            ? '#88B4E6'
            : '#FFB26B';
    return (
      <svg {...commonProps}>
        <path
          d="M24 6C34 6 39 20 39 29C39 38 32.5 42 24 42C15.5 42 9 38 9 29C9 20 14 6 24 6Z"
          fill={body}
          stroke="#1B0904"
          strokeWidth="3.2"
        />
        <circle cx="19" cy="24" r="3.6" fill={spot} />
        <circle cx="29.5" cy="30" r="4.2" fill={spot} />
        <circle cx="26" cy="16" r="2.3" fill={spot} />
        <ellipse cx="17" cy="15" rx="2.2" ry="4" transform="rotate(18 17 15)" fill="#FFFFFF" opacity="0.72" />
      </svg>
    );
  }

  if (itemId === 'quality_capsule') {
    return (
      <svg {...commonProps}>
        <g transform="rotate(-32 24 24)">
          <rect x="13" y="8" width="22" height="32" rx="11" fill="#FFF7D6" stroke="#1B0904" strokeWidth="3.2" />
          <path d="M13 24V19A11 11 0 0 1 35 19V24Z" fill="#FF9E1B" stroke="#1B0904" strokeWidth="3" />
          <path d="M19 14L20 17L23 18L20 19L19 22L18 19L15 18L18 17Z" fill="#FFFDF2" />
        </g>
      </svg>
    );
  }

  if (itemId === 'mega_core' || itemId === 'iv_stone') {
    const fill = itemId === 'mega_core' ? '#1CD8FF' : '#74B9FF';
    const hi = itemId === 'mega_core' ? '#D6FBFF' : '#FFF4B0';
    return (
      <svg {...commonProps}>
        <polygon points="24,5 39,19 32,42 16,42 9,19" fill={fill} stroke="#1B0904" strokeWidth="3.2" strokeLinejoin="round" />
        <polygon points="24,10 33,20 24,36 15,20" fill={hi} opacity="0.65" />
      </svg>
    );
  }

  if (itemId === 'ev_fruit') {
    return (
      <svg {...commonProps}>
        <path d="M24 12C27 7 33 6 36 9C33 13 28 14 24 12Z" fill="#2CA818" stroke="#1B0904" strokeWidth="2.4" />
        <circle cx="24" cy="27" r="14" fill="#8AE622" stroke="#1B0904" strokeWidth="3.2" />
        <circle cx="19" cy="22" r="3.4" fill="#E8FFBF" opacity="0.8" />
      </svg>
    );
  }

  if (itemId === 'restore_card') {
    return (
      <svg {...commonProps}>
        <rect x="9" y="6" width="30" height="36" rx="4" fill="#FFD34F" stroke="#1B0904" strokeWidth="3" />
        <rect x="13" y="10" width="22" height="28" rx="2" fill="#2A58C8" stroke="#1B0904" strokeWidth="2" />
        <path d="M29 22A6 6 0 1 0 27 29" fill="none" stroke="#FFF4B0" strokeWidth="3" strokeLinecap="round" />
        <polygon points="31,17 31,24 25,22" fill="#FFF4B0" />
      </svg>
    );
  }

  if (itemId === 'dish_levelup') {
    return (
      <svg {...commonProps}>
        <ellipse cx="24" cy="34" rx="18" ry="6" fill="#FFF7E2" stroke="#1B0904" strokeWidth="3" />
        <path d="M10 32C11 21 17 17 24 17C31 17 37 21 38 32Z" fill="#FF9E2C" stroke="#1B0904" strokeWidth="3" />
        <path d="M18 12C18 9 20 8 20 6M24 11C24 8 26 7 26 5M30 12C30 9 32 8 32 6" stroke="#FFF9E6" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }

  if (itemId === 'dragon_orb') {
    return (
      <svg {...commonProps}>
        <circle cx="24" cy="24" r="17" fill="#FF6B1A" stroke="#1B0904" strokeWidth="3.2" />
        <circle cx="24" cy="24" r="11" fill="#FFD34F" opacity="0.85" />
        <polygon points="24,14 26.8,20.5 34,21 28.4,25.5 30,32.5 24,28.8 18,32.5 19.6,25.5 14,21 21.2,20.5" fill="#C91C0C" />
        <circle cx="17" cy="15" r="3" fill="#FFFFFF" opacity="0.8" />
      </svg>
    );
  }

  return (
    <svg {...commonProps}>
      <polygon
        points="24,6 29.5,17.5 42,19 32.8,27.6 35.2,40 24,33.8 12.8,40 15.2,27.6 6,19 18.5,17.5"
        fill="#FFD34F"
        stroke="#1B0904"
        strokeWidth="3"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const UiIcon: React.FC<{
  name: UiIconKey;
  size?: number;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  shadow?: boolean;
}> = ({ name, size = 36, alt = '', className, style, shadow = true }) => {
  const [failed, setFailed] = useState(false);
  const rawSrc = UI_ICONS[name];
  const resolvedSrc = assetUrl(rawSrc);

  useEffect(() => {
    setFailed(false);
  }, [name]);

  if (failed) {
    const fallbackItemId =
      name === 'battlePotion'
        ? 'potion_small'
        : name === 'feast'
          ? 'dish_levelup'
          : name === 'times'
            ? 'restore_card'
            : name === 'summon'
              ? 'dragon_orb'
              : 'ball_normal';
    return (
      <ItemFallbackSvg
        itemId={fallbackItemId}
        size={size}
        alt={alt}
        className={className}
        style={{
          filter: shadow ? 'drop-shadow(0 2px 2px rgba(0,0,0,0.52))' : undefined,
          ...style,
        }}
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      width={size}
      height={size}
      alt={alt}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) {
          return;
        }
        setFailed(true);
      }}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        flexShrink: 0,
        filter: shadow ? 'drop-shadow(0 2px 2px rgba(0,0,0,0.52))' : undefined,
        ...style,
      }}
    />
  );
};

/** 统一道具 PNG 图标组件（加载失败自动降级为厚描边卡通 SVG，绝不出现裂图） */
export const ItemSpriteIcon: React.FC<{
  itemId: string;
  size?: number;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  glow?: boolean;
}> = ({ itemId, size = 48, alt = '', className, style, glow = false }) => {
  const [failed, setFailed] = useState(false);
  const rawSrc = ITEM_ICONS[itemId] ?? `./assets/items/${itemId}.png`;
  const src = assetUrl(rawSrc);

  useEffect(() => {
    setFailed(false);
  }, [itemId]);

  const filterVal = glow
    ? 'drop-shadow(0 0 6px rgba(255, 232, 140, 0.85)) drop-shadow(0 2px 2px rgba(0, 0, 0, 0.45))'
    : 'drop-shadow(0 2px 2px rgba(0, 0, 0, 0.42))';

  if (failed) {
    return (
      <ItemFallbackSvg
        itemId={itemId}
        size={size}
        alt={alt}
        className={className}
        style={{ filter: filterVal, ...style }}
      />
    );
  }

  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={alt}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) {
          return;
        }
        setFailed(true);
      }}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        flexShrink: 0,
        filter: filterVal,
        ...style,
      }}
    />
  );
};

export type GhibliFrameVariant = 'wood_parchment' | 'crimson_gold' | 'azure_brass' | 'meadow_wood';

function mapModalVariantToGhibli(v?: ModalVariant | GhibliFrameVariant): GhibliFrameVariant {
  if (!v || v === 'parchment' || v === 'plaid' || v === 'wood_parchment') return 'wood_parchment';
  if (v === 'crimson' || v === 'crimson_gold') return 'crimson_gold';
  if (v === 'blue_steel' || v === 'azure_brass') return 'azure_brass';
  if (v === 'wood_spring' || v === 'meadow_wood') return 'meadow_wood';
  return 'wood_parchment';
}

/** 9-slice style Sunny Ghibli cedar-wood / brass / parchment illustrated frame */
export const GhibliFrame: React.FC<{
  variant?: GhibliFrameVariant | ModalVariant;
  parchmentSurface?: boolean;
  showRivets?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({
  variant = 'wood_parchment',
  parchmentSurface = false,
  showRivets = true,
  className = '',
  style,
  children,
}) => {
  const resolved = mapModalVariantToGhibli(variant);
  return (
    <div
      className={`ghibli-frame ghibli-frame--${resolved} ${className}`.trim()}
      style={style}
    >
      {showRivets && (
        <>
          <span className="ghibli-frame-rivet ghibli-frame-rivet--tl" aria-hidden="true" />
          <span className="ghibli-frame-rivet ghibli-frame-rivet--tr" aria-hidden="true" />
          <span className="ghibli-frame-rivet ghibli-frame-rivet--bl" aria-hidden="true" />
          <span className="ghibli-frame-rivet ghibli-frame-rivet--br" aria-hidden="true" />
        </>
      )}
      {parchmentSurface ? <div className="ghibli-frame-surface">{children}</div> : children}
    </div>
  );
};

export interface UnifiedModalProps {
  title: string;
  icon?: UiIconKey | HandPaintedIconName;
  modalId?: string;
  onClose: () => void;
  width?: number;
  height?: number;
  maxHeight?: number;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  bodyStyle?: React.CSSProperties;
  bodyClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
  locked?: boolean;
  variant?: GhibliFrameVariant | ModalVariant;
  backdropImage?: string;
  backdropScrim?: string;
  breakingTitle?: boolean;
  zoomFromParty?: boolean;
  compact?: boolean;
  hideClose?: boolean;
  className?: string;
  shellClassName?: string;
  shellStyle?: React.CSSProperties;
  silent?: boolean;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Unified 2013 Four-Material Modal Shell with Focus Trap, Lock Guard & Authentic Framing */
export const UnifiedModal: React.FC<UnifiedModalProps> = ({
  title,
  icon,
  modalId,
  onClose,
  width = 880,
  height,
  maxHeight = 640,
  headerLeft,
  headerRight,
  bodyStyle,
  bodyClassName = '',
  footer,
  children,
  closeOnBackdrop = true,
  closeOnEsc = true,
  locked = false,
  variant = 'wood_parchment',
  backdropImage,
  backdropScrim,
  breakingTitle = false,
  zoomFromParty = false,
  compact = false,
  hideClose = false,
  className = '',
  shellClassName = '',
  shellStyle,
  silent = false,
}) => {
  const closedByUserRef = useRef(false);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const handleUserClose = React.useCallback(() => {
    if (locked) return;
    if (!silent && !closedByUserRef.current) {
      closedByUserRef.current = true;
      audio.playSfx('uiClose');
    }
    onClose();
  }, [locked, onClose, silent]);

  useEffect(() => {
    closedByUserRef.current = false;
    if (!silent) {
      audio.playSfx('uiOpen');
    }
  }, [silent]);

  // Modal Focus Stack: autofocus inside modal on open & restore prior focus on close
  useEffect(() => {
    const prevFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const raf = window.requestAnimationFrame(() => {
      const shell = shellRef.current;
      if (!shell) return;
      if (shell.contains(document.activeElement)) return;
      const autoTarget = shell.querySelector<HTMLElement>('[data-autofocus="true"]');
      if (autoTarget && !autoTarget.hasAttribute('disabled')) {
        autoTarget.focus();
        return;
      }
      shell.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        try {
          prevFocus.focus({ preventScroll: true });
        } catch {
          // ignore focus restoration failure on detached/hidden elements
        }
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!locked && closeOnEsc) {
          handleUserClose();
        }
        return;
      }
      if (e.key === 'Tab') {
        const shell = shellRef.current;
        if (!shell) return;
        const focusables = Array.from(shell.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el.getClientRects().length > 0,
        );
        if (focusables.length === 0) {
          e.preventDefault();
          shell.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !shell.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !shell.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [closeOnEsc, handleUserClose, locked]);

  const resolvedVariant = mapModalVariantToGhibli(variant);
  const renderIcon = () => {
    if (!icon) return null;
    if (icon in UI_ICONS) {
      return <UiIcon name={icon as UiIconKey} size={breakingTitle ? 26 : 22} />;
    }
    return <HandPaintedIcon name={icon as HandPaintedIconName} size={breakingTitle ? 24 : 20} />;
  };

  return (
    <div
      className="ghibli-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (!locked && closeOnBackdrop && e.target === e.currentTarget) handleUserClose();
      }}
    >
      <div
        ref={shellRef}
        tabIndex={-1}
        data-modal={modalId}
        className={[
          'ghibli-modal-shell',
          'flash-modal-shell',
          zoomFromParty ? 'sn-modal-zoom-party' : '',
          breakingTitle && !compact ? 'has-breaking-title' : '',
          shellClassName,
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          width: `min(100%, ${width}px)`,
          height: height ? `min(100%, ${height}px)` : undefined,
          maxHeight: breakingTitle && !compact ? Math.min(maxHeight, 620) : maxHeight,
          outline: 'none',
          ...shellStyle,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <GhibliFrame variant={resolvedVariant} className={className}>
          {backdropImage && (
            <div className="ghibli-modal-clip" aria-hidden="true">
              <img
                src={assetUrl(backdropImage)}
                alt=""
                draggable={false}
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                className="flash-modal-backdrop-img"
              />
              {backdropScrim && (
                <div className="flash-modal-backdrop-scrim" style={{ background: backdropScrim }} />
              )}
            </div>
          )}

          {!hideClose && (
            <button
              type="button"
              className="ghibli-modal-close flash-close-x"
              disabled={locked}
              onClick={handleUserClose}
              aria-label="关闭"
              title={locked ? '处理中，请稍候' : '关闭 (Esc)'}
            >
              <HandPaintedIcon name="close" size={14} color="#1E0B03" />
            </button>
          )}

          {!compact && (
            <div className="ghibli-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <div className="ghibli-modal-title">
                  {renderIcon()}
                  <span>{title}</span>
                </div>
                {headerLeft}
              </div>
              {headerRight && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  {headerRight}
                </div>
              )}
            </div>
          )}

          <div
            data-modal-body="true"
            className={`ghibli-modal-body flash-modal-body ${bodyClassName}`.trim()}
            style={bodyStyle}
          >
            {children}
          </div>

          {footer && <div className="ghibli-modal-foot">{footer}</div>}
        </GhibliFrame>
      </div>
    </div>
  );
};

/** 经典破框亮黄方块 X 关闭钮 */
export const FlashCloseBtn: React.FC<{
  onClick: () => void;
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ onClick, label = '关闭', className = '', style }) => (
  <button
    type="button"
    className={`flash-close-x ${className}`.trim()}
    style={style}
    onClick={onClick}
    aria-label={label}
    title={label}
  >
    <HandPaintedIcon name="close" size={14} color="#2A0E04" />
  </button>
);

/** Backward-compatible FlashModal thin wrapper around UnifiedModal */
export const FlashModal: React.FC<{
  title: string;
  icon?: UiIconKey;
  onClose: () => void;
  width?: number;
  height?: number;
  maxHeight?: number;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  bodyStyle?: React.CSSProperties;
  bodyClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
  locked?: boolean;
  variant?: ModalVariant;
  backdropImage?: string;
  backdropScrim?: string;
  breakingTitle?: boolean;
  zoomFromParty?: boolean;
  compact?: boolean;
  hideClose?: boolean;
  className?: string;
  shellStyle?: React.CSSProperties;
}> = ({ maxHeight = 620, ...rest }) => (
  <UnifiedModal maxHeight={Math.max(maxHeight, 560)} {...rest} />
);

export type GhibliButtonVariant = 'gold' | 'wood' | 'meadow' | 'azure' | 'crimson' | 'copper' | 'green' | 'blue' | 'danger';

export const GhibliButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: GhibliButtonVariant;
    silent?: boolean;
  }
> = ({ variant = 'wood', silent = false, className = '', type = 'button', onClick, ...rest }) => {
  const mapped =
    variant === 'copper' ? 'wood'
      : variant === 'green' ? 'meadow'
        : variant === 'blue' ? 'azure'
          : variant === 'danger' ? 'crimson'
            : variant;
  return (
    <button
      type={type}
      className={`ghibli-btn ghibli-btn--${mapped}${className ? ` ${className}` : ''}`}
      onClick={(e) => {
        if (!silent) audio.playSfx('cardSnap');
        onClick?.(e);
      }}
      {...rest}
    />
  );
};

export const GhibliToggle: React.FC<{
  on: boolean;
  onLabel?: string;
  offLabel?: string;
  onClick: () => void;
  ariaLabel?: string;
  disabled?: boolean;
}> = ({ on, onLabel = '开', offLabel = '关', onClick, ariaLabel, disabled = false }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={ariaLabel}
    disabled={disabled}
    className={`ghibli-toggle ${on ? 'ghibli-toggle--on' : 'ghibli-toggle--off'}`}
    onClick={() => {
      audio.playSfx('cardSnap');
      onClick();
    }}
  >
    {on ? onLabel : offLabel}
  </button>
);

export interface GhibliChoiceOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
}

export function GhibliChoiceGroup<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: ReadonlyArray<GhibliChoiceOption<T>>;
  onChange: (next: T) => void;
  ariaLabel?: string;
}): React.ReactElement {
  return (
    <div className="ghibli-choices" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            className={`ghibli-choice${active ? ' is-active' : ''}`}
            onClick={() => {
              audio.playSfx('cardSnap');
              onChange(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Custom wooden-track + brass-fill + Poke-gem thumb slider (zero <input type="range">) */
export const GhibliSlider: React.FC<{
  value: number;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel?: string;
  formatValue?: (val: number) => string;
  onChange: (next: number) => void;
  className?: string;
}> = ({
  value,
  min = 0,
  max = 100,
  step = 1,
  ariaLabel,
  formatValue,
  onChange,
  className = '',
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const span = Math.max(0.0001, max - min);
  const clamped = Math.max(min, Math.min(max, value));
  const pct = ((clamped - min) / span) * 100;

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
    const raw = min + ratio * span;
    const snapped = Math.round(raw / step) * step;
    const next = Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
    onChange(next);
  };

  return (
    <div className={`ghibli-slider ${className}`.trim()}>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        className="ghibli-slider-track"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1 || e.pointerType === 'touch') {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              updateFromClientX(e.clientX);
            }
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(Math.max(min, Number((clamped - step).toFixed(4))));
          } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(Math.min(max, Number((clamped + step).toFixed(4))));
          } else if (e.key === 'Home') {
            e.preventDefault();
            onChange(min);
          } else if (e.key === 'End') {
            e.preventDefault();
            onChange(max);
          }
        }}
      >
        <div className="ghibli-slider-fill" style={{ width: `${pct}%` }} />
        <div className="ghibli-slider-thumb" style={{ left: `${pct}%` }} />
      </div>
      <span className="ghibli-slider-badge">
        {formatValue ? formatValue(clamped) : `${Math.round(pct)}%`}
      </span>
    </div>
  );
};

export interface GhibliSelectOption<T extends string> {
  value: T;
  label: string;
}

/** Custom parchment & brass dropdown popover (zero <select>) */
export function GhibliSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '请选择',
  className = '',
  style,
}: {
  value: T;
  options: ReadonlyArray<GhibliSelectOption<T>>;
  onChange: (next: T) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [open]);

  return (
    <div ref={rootRef} className={`ghibli-select ${className}`.trim()} style={style}>
      <button
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="ghibli-select-trigger"
        onClick={() => {
          audio.playSfx('cardSnap');
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current ? current.label : placeholder}
        </span>
        <HandPaintedIcon
          name="chevronDown"
          size={14}
          style={{
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 140ms ease',
          }}
        />
      </button>

      {open && (
        <div className="ghibli-select-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                className={`ghibli-select-option${active ? ' is-selected' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span>{opt.label}</span>
                {active && <HandPaintedIcon name="check" size={13} color="#1E0B03" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Solid grooved illustrated empty slot with Pokeball seal (zero dashed border!) */
export const GhibliEmptySlot: React.FC<{
  label?: string;
  subLabel?: string;
  dark?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ label, subLabel, dark = false, className = '', style, children }) => (
  <div
    className={`ghibli-empty-slot ${dark ? 'ghibli-empty-slot--dark' : ''} ${className}`.trim()}
    style={style}
  >
    {children ?? (
      <>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ opacity: 0.48 }}>
          <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M2.5 12H8.5L10.5 14.5H13.5L15.5 12H21.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <polygon points="12,8.5 14.5,13 9.5,13" fill="currentColor" opacity="0.65" />
        </svg>
        {label && <span>{label}</span>}
        {subLabel && <span style={{ fontSize: 11, opacity: 0.78 }}>{subLabel}</span>}
      </>
    )}
  </div>
);

/** 渐隐金线斜切属性行（等级固定亮青 #46B4FF，性格唯一天蓝 #2B9BE8，绝不渲染死灰 '—'！） */
export interface GoldStatRowProps {
  label: string;
  value: React.ReactNode;
  delta?: number;
  isLevel?: boolean;
  isNature?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export const GoldStatRow: React.FC<GoldStatRowProps> = ({
  label,
  value,
  delta,
  isLevel = false,
  isNature = false,
  className = '',
  style,
}) => (
  <div
    className={[
      'sn-gold-stat-row',
      isLevel ? 'is-level' : '',
      isNature ? 'is-nature' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')}
    style={style}
  >
    <span className="sn-gold-stat-row__tag">{label}</span>
    <span className="sn-gold-stat-row__right">
      <span className="sn-gold-stat-row__val tabular">{value}</span>
      {typeof delta === 'number' && delta > 0 && (
        <span className="sn-gold-stat-row__delta tabular">▲ +{delta}</span>
      )}
      {typeof delta === 'number' && delta < 0 && (
        <span
          className="sn-gold-stat-row__delta tabular"
          style={{ color: '#FF6B5E', WebkitTextStroke: '1.8px #3A0806' }}
        >
          ▼ {delta}
        </span>
      )}
    </span>
  </div>
);

/** 暖奶油黄正方形道具槽（原版 3×4 精灵道具 / 4×3 局外背包） */
export interface CreamItemSlotProps {
  itemId?: string;
  count?: number;
  badge?: string;
  battleOnly?: boolean;
  selected?: boolean;
  disabled?: boolean;
  empty?: boolean;
  fluid?: boolean;
  size?: number;
  iconSize?: number;
  title?: string;
  alt?: string;
  onClick?: () => void;
  onMouseEnter?: React.MouseEventHandler<HTMLButtonElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLButtonElement>;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export const CreamItemSlot: React.FC<CreamItemSlotProps> = ({
  itemId,
  count,
  badge,
  battleOnly = false,
  selected = false,
  disabled = false,
  empty,
  fluid = false,
  size,
  iconSize,
  title,
  alt = '',
  onClick,
  onMouseEnter,
  onMouseLeave,
  className = '',
  style,
  children,
}) => {
  const isEmpty = empty ?? (!itemId && !children);
  const resolvedIconSize = iconSize ?? (size ? Math.round(size * 0.68) : 48);
  const sizeStyle: React.CSSProperties | undefined =
    !fluid && size ? { width: size, height: size } : undefined;

  if (isEmpty) {
    return (
      <div
        className={`sn-cream-slot is-empty ${fluid ? 'is-fluid' : ''} ${className}`.trim()}
        style={{ ...sizeStyle, ...style }}
        aria-hidden="true"
      />
    );
  }

  return (
    <button
      type="button"
      className={[
        'sn-cream-slot',
        fluid ? 'is-fluid' : '',
        selected ? 'is-selected' : '',
        disabled ? 'is-disabled' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ ...sizeStyle, ...style }}
      disabled={disabled}
      title={title}
      aria-label={title || alt || itemId}
      aria-pressed={selected || undefined}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {badge && <span className="sn-cream-slot__badge">{badge}</span>}
      {battleOnly && (
        <span className="sn-cream-slot__battle-tag" title="仅限战斗中使用">
          战
        </span>
      )}
      {children ?? (itemId ? <ItemSpriteIcon itemId={itemId} size={resolvedIconSize} alt={alt} /> : null)}
      {typeof count === 'number' && (
        <span className="sn-cream-slot__count tabular">×{count}</span>
      )}
    </button>
  );
};

/** 暖棕 4px 点阵微纹理商店道具卡（复刻 41_honor_shop_ui.jpg） */
export interface ShopDotCardProps {
  itemId: string;
  name: string;
  price: number;
  currency?: 'pearls' | 'stamps' | 'honor';
  priceLabel?: string;
  priceIcon?: React.ReactNode;
  stock?: number | string;
  stockLabel?: string;
  tag?: string;
  buyLabel?: string;
  canAfford?: boolean;
  disabled?: boolean;
  description?: string;
  iconSize?: number;
  onBuy: () => void;
  onSelect?: () => void;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
  className?: string;
  style?: React.CSSProperties;
}

export const ShopDotCard: React.FC<ShopDotCardProps> = ({
  itemId,
  name,
  price,
  currency = 'pearls',
  priceLabel,
  priceIcon,
  stock,
  stockLabel = '剩余',
  tag,
  buyLabel = '购买',
  canAfford = true,
  disabled = false,
  description,
  iconSize = 54,
  onBuy,
  onSelect,
  onMouseEnter,
  onMouseLeave,
  className = '',
  style,
}) => {
  const isBlocked = disabled || !canAfford;
  const resolvedLabel =
    priceLabel ?? (currency === 'stamps' ? '邮票' : currency === 'honor' ? '荣誉值' : '珍珠');
  const resolvedIcon =
    priceIcon ??
    (currency === 'stamps' ? (
      <StampBadge size={14} />
    ) : currency === 'honor' ? (
      <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path
          d="M10 2L17 5V10.5C17 14.5 13.8 17.4 10 18.5C6.2 17.4 3 14.5 3 10.5V5L10 2Z"
          fill="#FFD34F"
          stroke="#1B0904"
          strokeWidth="2"
        />
      </svg>
    ) : (
      <PearlDot size={14} />
    ));

  return (
    <div
      className={`sn-shop-dot-card ${className}`.trim()}
      style={style}
      title={description}
      onClick={onSelect}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="sn-shop-dot-card__title">{name}</div>

      <div className="sn-shop-dot-card__art">
        {tag && <span className="sn-shop-dot-card__tag">{tag}</span>}
        <ItemSpriteIcon itemId={itemId} size={iconSize} alt={name} glow />
      </div>

      <div className="sn-shop-dot-card__foot">
        <div className="sn-shop-dot-card__price-col">
          <span className="sn-shop-dot-card__price-label">{resolvedLabel}</span>
          <span className="sn-shop-dot-card__price-box tabular">
            {resolvedIcon}
            <span>{price.toLocaleString()}</span>
          </span>
        </div>

        <div className="sn-shop-dot-card__buy-col">
          {stock !== undefined && (
            <span className="sn-shop-dot-card__stock tabular">
              {stockLabel}: {stock}
            </span>
          )}
          <button
            type="button"
            className="sn-btn-slant sn-btn-slant--single-left"
            disabled={isBlocked}
            onClick={(e) => {
              e.stopPropagation();
              onBuy();
            }}
          >
            {buyLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/** 原版左下角非模态入包/入库轻提示（4399 HD 245247 / 240989：`[物品] >> [红黑背包]`） */
export interface BagPickupToastProps {
  itemId?: string;
  itemName: string;
  count?: number;
  destination?: 'bag' | 'warehouse';
  iconSrc?: string;
  message?: string;
  className?: string;
  style?: React.CSSProperties;
  onDismiss?: () => void;
}

export const BagPickupToast: React.FC<BagPickupToastProps> = ({
  itemId,
  itemName,
  count,
  destination = 'bag',
  iconSrc,
  message,
  className = '',
  style,
  onDismiss,
}) => {
  const destLabel = destination === 'warehouse' ? '精灵仓库' : '背包';
  const destIcon: UiIconKey = destination === 'warehouse' ? 'party' : 'bag';
  const countPrefix = typeof count === 'number' && count > 1 ? `${count}个 ` : '';
  const handleClick = onDismiss
    ? (e: React.MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        onDismiss();
      }
    : undefined;

  return (
    <div
      className={`sn-pickup-toast${onDismiss ? ' sn-pickup-toast--dismissible' : ''} ${className}`.trim()}
      style={style}
      role="status"
      aria-live="polite"
      title={onDismiss ? '点击关闭' : undefined}
      onClick={handleClick}
    >
      <span className="sn-pickup-toast__pair">
        <span className="sn-pickup-toast__slot">
          {iconSrc ? (
            <img
              src={assetUrl(iconSrc)}
              alt={itemName}
              width={26}
              height={26}
              draggable={false}
              style={{ width: 26, height: 26, objectFit: 'contain' }}
            />
          ) : itemId ? (
            <ItemSpriteIcon itemId={itemId} size={26} alt={itemName} />
          ) : (
            <PearlDot size={20} />
          )}
        </span>
        <span className="sn-pickup-toast__chevrons" aria-hidden="true">
          &raquo;&raquo;
        </span>
        <UiIcon name={destIcon} size={30} className="sn-pickup-toast__bag" />
      </span>
      <span className="sn-pickup-toast__text">
        {message ?? (
          <>
            {countPrefix}
            <span className="sn-pickup-toast__name">{itemName}</span> 已放入{destLabel}！
          </>
        )}
      </span>
    </div>
  );
};

/** 简洁珍珠 / 邮票徽章图标（零 emoji） */
export const PearlDot: React.FC<{ size?: number }> = ({ size = 16 }) => {
  const gradId = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
        <radialGradient id={gradId} cx="35%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="45%" stopColor="#FFE99A" />
          <stop offset="100%" stopColor="#D98A1C" />
        </radialGradient>
      </defs>
      <circle cx="10" cy="10" r="8.2" fill={`url(#${gradId})`} stroke="#1B0904" strokeWidth="2.2" />
      <circle cx="7.2" cy="6.8" r="2.1" fill="#FFFFFF" opacity="0.92" />
    </svg>
  );
};

export const StampBadge: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect x="2" y="3" width="16" height="14" rx="2" fill="#FF6B57" stroke="#1B0904" strokeWidth="2.2" />
    <rect x="4.6" y="5.6" width="10.8" height="8.8" fill="#FFF3C4" />
    <polygon points="10,6.6 12.6,11.8 7.4,11.8" fill="#E6931B" stroke="#1B0904" strokeWidth="1" />
  </svg>
);

/** 五颗光泽红宝石亲密心（用图形替代文字！） */
export const IntimacyHearts: React.FC<{ value: number; max?: number; size?: number }> = ({
  value,
  max = 5,
  size = 16,
}) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }} aria-label={`亲密度 ${value}/${max}`}>
    {Array.from({ length: max }).map((_, i) => {
      const lit = i < value;
      return (
        <svg key={i} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M10 17.2C10 17.2 2.5 12.2 2.5 7.2C2.5 4.8 4.4 3 6.7 3C8.2 3 9.4 3.8 10 4.9C10.6 3.8 11.8 3 13.3 3C15.6 3 17.5 4.8 17.5 7.2C17.5 12.2 10 17.2 10 17.2Z"
            fill={lit ? '#FF4769' : '#3E1C14'}
            stroke="#1B0904"
            strokeWidth="1.8"
          />
          {lit && <circle cx="6.8" cy="6.6" r="1.4" fill="#FFD1DC" />}
        </svg>
      );
    })}
  </span>
);

/** 1–5 品质皇冠条（1–4 金冠 + 5P / 异色触发第 5 颗动态彩虹幻彩冠！） */
export interface CrownStripProps {
  quality: number;
  isShiny?: boolean;
  max?: number;
  size?: number;
  showEmpty?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export const CrownStrip: React.FC<CrownStripProps> = ({
  quality,
  isShiny = false,
  max = 5,
  size = 16,
  showEmpty = true,
  className = '',
  style,
}) => {
  const uid = useId();
  const hasRainbow = quality >= 5 || isShiny;
  const filledCount = hasRainbow ? Math.max(5, Math.min(max, Math.round(quality))) : Math.max(1, Math.min(max, Math.round(quality)));
  const totalSlots = showEmpty ? max : filledCount;

  return (
    <span
      className={className}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 2, ...style }}
      aria-label={hasRainbow ? `${filledCount}品 异色` : `${filledCount}品`}
    >
      {Array.from({ length: totalSlots }).map((_, i) => {
        const filled = i < filledCount;
        const isFifthRainbow = i === 4 && hasRainbow;
        const gradId = `${uid}_rb_${i}`;
        const goldId = `${uid}_gd_${i}`;
        const svgEl = (
          <svg width={size} height={size} viewBox="0 0 22 18" aria-hidden="true">
            <defs>
              <linearGradient id={goldId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFF6A8" />
                <stop offset="48%" stopColor="#FFD34F" />
                <stop offset="100%" stopColor="#D67C0E" />
              </linearGradient>
              <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FF5EC4" />
                <stop offset="38%" stopColor="#4CE8FF" />
                <stop offset="72%" stopColor="#7BFF75" />
                <stop offset="100%" stopColor="#FFE14D" />
              </linearGradient>
            </defs>
            <path
              d="M2 15L1 5L6.5 9.5L11 2.5L15.5 9.5L21 5L20 15H2Z"
              fill={!filled ? '#361A12' : isFifthRainbow ? `url(#${gradId})` : `url(#${goldId})`}
              stroke="#1B0904"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            {filled && (
              <circle
                cx="11"
                cy="11.5"
                r="1.4"
                fill={isFifthRainbow ? '#FFFFFF' : '#FFF8D6'}
              />
            )}
          </svg>
        );
        return isFifthRainbow ? (
          <span key={i} className="sn-rainbow-crown">
            {svgEl}
          </span>
        ) : (
          <React.Fragment key={i}>{svgEl}</React.Fragment>
        );
      })}
    </span>
  );
};

/** 1–5 皇冠品质徽章（兼容旧导出，复用 CrownStrip） */
export const QualityCrowns: React.FC<{ grade: number; size?: number }> = ({ grade, size = 16 }) => (
  <CrownStrip quality={grade} size={size} showEmpty />
);

export interface MailAlertEnvelopeButtonProps {
  unreadCount: number;
  placement: 'overworld' | 'home' | 'manor';
  onClick: () => void;
}

/** 2013 风格浮动火漆奶油信封新信提醒（野外 / 小屋 / 庄园通用） */
export const MailAlertEnvelopeButton: React.FC<MailAlertEnvelopeButtonProps> = ({
  unreadCount,
  placement,
  onClick,
}) => {
  const uid = useId().replace(/:/g, '');
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <button
      type="button"
      className={`hud-float-icon-btn h13-mail-alert-btn h13-mail-alert-btn--${placement}`}
      onClick={onClick}
      aria-label={`精灵信箱，有 ${unreadCount} 封未读新信`}
      title={`精灵信箱 · 有 ${unreadCount} 封未读新信（点击查看并领取谢礼）`}
    >
      <span className="h13-mail-alert-badge tabular" aria-hidden="true">
        {badgeText}
      </span>
      <span className="h13-mail-alert-art" aria-hidden="true">
        <svg width="42" height="32" viewBox="0 0 56 44" fill="none">
          <defs>
            <linearGradient id={`${uid}_paper`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFDF4" />
              <stop offset="62%" stopColor="#FBEAB8" />
              <stop offset="100%" stopColor="#E9C77B" />
            </linearGradient>
            <linearGradient id={`${uid}_flap`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFF6CE" />
              <stop offset="55%" stopColor="#F8D26A" />
              <stop offset="100%" stopColor="#D99824" />
            </linearGradient>
            <radialGradient id={`${uid}_wax`} cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FF7A68" />
              <stop offset="48%" stopColor="#D92B1B" />
              <stop offset="100%" stopColor="#851107" />
            </radialGradient>
          </defs>
          {/* Soft sparkle stars */}
          <path d="M6 7L7.2 4.2L8.4 7L11.2 8.2L8.4 9.4L7.2 12.2L6 9.4L3.2 8.2Z" fill="#FFE866" stroke="#1E0B03" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M47 4.5L47.9 2.4L48.8 4.5L50.9 5.4L48.8 6.3L47.9 8.4L47 6.3L44.9 5.4Z" fill="#FFF4B0" stroke="#1E0B03" strokeWidth="1.1" strokeLinejoin="round" />
          {/* Cream envelope body */}
          <rect
            x="6"
            y="10"
            width="44"
            height="30"
            rx="5"
            fill={`url(#${uid}_paper)`}
            stroke="#1E0B03"
            strokeWidth="2.5"
          />
          {/* Subtle inner folds */}
          <path d="M8.5 38L22 25.5M47.5 38L34 25.5" stroke="#B67B32" strokeWidth="1.8" strokeLinecap="round" opacity="0.72" />
          {/* Golden top flap */}
          <path
            d="M7.5 11.5L28 27L48.5 11.5"
            fill={`url(#${uid}_flap)`}
            stroke="#1E0B03"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Crimson-gold wax seal */}
          <circle cx="28" cy="25.5" r="7.2" fill={`url(#${uid}_wax)`} stroke="#1E0B03" strokeWidth="2.1" />
          <circle cx="28" cy="25.5" r="4.8" fill="none" stroke="#FFD670" strokeWidth="1.1" opacity="0.88" />
          <path
            d="M28 21.8L29.1 24.3L31.7 25.5L29.1 26.7L28 29.2L26.9 26.7L24.3 25.5L26.9 24.3Z"
            fill="#FFF5B8"
          />
        </svg>
      </span>
      <span className="h13-mail-alert-label">有新信</span>
    </button>
  );
};
