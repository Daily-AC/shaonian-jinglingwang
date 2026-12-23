import React from 'react';
import { assetUrl } from '../utils/assetUrl.ts';
import { getNpcAssetPath } from '../utils/npcAssetPath.ts';
import { HD_HEIGHT, HD_WIDTH, worldToHd } from '../engine/stageScale.ts';

const STAGE_W = HD_WIDTH;
const STAGE_H = HD_HEIGHT;
const BUBBLE_W = 376;
const BUBBLE_EST_H = 136;

export interface SpotlightTarget {
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
  isWorldCoords?: boolean;
}

export interface TutorialSpotlightProps {
  /** 若省略或为 null，则展示顶部居中（地图铭牌下方）不遮挡操作的紧凑暖色指引条 */
  target?: SpotlightTarget | null;
  speaker?: string;
  message: string;
  subHint?: string;
  /** 可选徽章（仅在 target 聚光灯模式显示，非阻塞指引条保持纯净无技术步数） */
  stepBadge?: string;
  allowBackdropPassThrough?: boolean;
  /** 可选确认按钮回调（如「我知道了」） */
  onAdvance?: () => void;
  advanceLabel?: string;
  /** 右上角图标行下方安静隐藏指引（仅关闭引导层，不跳过实际奖励） */
  onSkipGuides: () => void;
}

const PointerTriangle: React.FC<{ direction: 'up' | 'down'; left: number; top: number }> = ({
  direction,
  left,
  top,
}) => {
  const points = direction === 'down' ? '14,20 2,2 26,2' : '14,2 26,20 2,20';
  return (
    <svg
      width={28}
      height={22}
      viewBox="0 0 28 22"
      aria-hidden="true"
      style={{
        position: 'absolute',
        left,
        top,
        pointerEvents: 'none',
        filter: 'drop-shadow(0 2px 2px rgba(27, 9, 4, 0.72))',
        animation: 'gentleFloat 0.9s ease-in-out infinite',
      }}
    >
      <polygon
        points={points}
        fill="#FFE45E"
        stroke="#1B0904"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <polygon
        points={direction === 'down' ? '14,15 7,5 21,5' : '14,7 21,17 7,17'}
        fill="#FFF8C4"
      />
    </svg>
  );
};

export const TutorialSpotlight: React.FC<TutorialSpotlightProps> = ({
  target,
  speaker = '小武',
  message,
  subHint,
  stepBadge,
  allowBackdropPassThrough = false,
  onAdvance,
  advanceLabel = '我知道了',
  onSkipGuides,
}) => {
  const scrimPointer: React.CSSProperties['pointerEvents'] = allowBackdropPassThrough
    ? 'none'
    : 'auto';

  const pad = 4;
  const resolvedTarget = target && target.isWorldCoords
    ? (() => {
        const tl = worldToHd(target.x, target.y);
        const br = worldToHd(target.x + target.w, target.y + target.h);
        return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y, radius: target.radius };
      })()
    : target;
  const tx = resolvedTarget ? Math.max(0, Math.min(STAGE_W, resolvedTarget.x - pad)) : 0;
  const ty = resolvedTarget ? Math.max(0, Math.min(STAGE_H, resolvedTarget.y - pad)) : 0;
  const tw = resolvedTarget ? Math.max(12, Math.min(STAGE_W - tx, resolvedTarget.w + pad * 2)) : 0;
  const th = resolvedTarget ? Math.max(12, Math.min(STAGE_H - ty, resolvedTarget.h + pad * 2)) : 0;
  const holeRadius = resolvedTarget?.radius ?? 10;

  const placeAbove = resolvedTarget ? resolvedTarget.y > 280 : false;
  const targetCenterX = resolvedTarget ? tx + tw / 2 : STAGE_W / 2;

  const bubbleLeft = target
    ? Math.max(16, Math.min(STAGE_W - 16 - BUBBLE_W, Math.round(targetCenterX - BUBBLE_W / 2)))
    : Math.round((STAGE_W - 472) / 2);

  const rawBubbleTop = target
    ? placeAbove
      ? ty - BUBBLE_EST_H - 26
      : ty + th + 26
    : STAGE_H - 180;

  const bubbleTop = Math.max(14, Math.min(STAGE_H - 16 - BUBBLE_EST_H, Math.round(rawBubbleTop)));

  const arrowLeft = Math.max(24, Math.min(STAGE_W - 52, Math.round(targetCenterX - 14)));
  const arrowTop = placeAbove
    ? Math.max(14, Math.round(ty - 24))
    : Math.min(STAGE_H - 36, Math.round(ty + th + 3));

  const scrimColor = 'rgba(10, 4, 2, 0.56)';

  return (
    <div
      role="region"
      aria-label="新手冒险指引"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 'var(--z-spotlight, 70)',
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      {/* 四块独立暗幕矩形，确保挖空区域内的真实按钮 100% 原生可点 */}
      {target && (
        <>
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: STAGE_W,
              height: ty,
              background: scrimColor,
              pointerEvents: scrimPointer,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: ty + th,
              width: STAGE_W,
              height: Math.max(0, STAGE_H - (ty + th)),
              background: scrimColor,
              pointerEvents: scrimPointer,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: ty,
              width: tx,
              height: th,
              background: scrimColor,
              pointerEvents: scrimPointer,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: tx + tw,
              top: ty,
              width: Math.max(0, STAGE_W - (tx + tw)),
              height: th,
              background: scrimColor,
              pointerEvents: scrimPointer,
            }}
          />

          {/* 脉冲金色聚光边框 */}
          <div
            style={{
              position: 'absolute',
              left: tx,
              top: ty,
              width: tw,
              height: th,
              borderRadius: holeRadius,
              border: '3px solid #FFE85E',
              pointerEvents: 'none',
              animation: 'spotlightPulse 1.2s ease-in-out infinite',
            }}
          />

          <PointerTriangle
            direction={placeAbove ? 'down' : 'up'}
            left={arrowLeft}
            top={arrowTop}
          />
        </>
      )}

      {/* 位于右上角「目标 / 福利」图标行正下方（>= 12px 垂直间距，绝不重叠！） */}
      <button
        type="button"
        onClick={onSkipGuides}
        style={{
          position: 'absolute',
          top: 74,
          right: 12,
          pointerEvents: 'auto',
          padding: '4px 11px',
          fontSize: 12,
          fontWeight: 800,
          lineHeight: 1.2,
          color: '#FFECC0',
          background: 'linear-gradient(180deg, #431B0E 0%, #240C05 100%)',
          border: '2px solid #1B0904',
          borderRadius: 999,
          boxShadow: 'inset 0 0 0 1px #A86416, 0 2px 0 #1B0904',
          opacity: 0.9,
          whiteSpace: 'nowrap',
          transition: 'opacity 100ms ease, transform 80ms ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.opacity = '1';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.opacity = '0.9';
        }}
      >
        跳过指引
      </button>

      {/* 暖奶油漫画指引气泡（聚光灯模式） / 顶部居中紧凑 1 行指引条（非阻塞模式，100% 避让全部底部传送阵与四角 HUD） */}
      {target ? (
        <div
          className="parchment-box"
          style={{
            position: 'absolute',
            left: bubbleLeft,
            top: bubbleTop,
            width: BUBBLE_W,
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 11,
            pointerEvents: 'auto',
            background: 'linear-gradient(180deg, #FFF9E2 0%, #F7E1A3 62%, #E5C169 100%)',
            animation: 'modalPop 180ms var(--ease-bounce)',
          }}
        >
          {/* 圆形小武微笑头像 */}
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: '50%',
              flexShrink: 0,
              overflow: 'hidden',
              background: 'radial-gradient(circle at 50% 35%, #FFEAA3, #E09128)',
              border: '3px solid #1B0904',
              boxShadow: 'inset 0 0 0 2px #FFF6C8, 0 2px 0 #1B0904',
            }}
          >
            <img
              src={assetUrl(getNpcAssetPath('xiaowu'))}
              alt={speaker}
              draggable={false}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: '50% 6%',
                transform: 'scale(1.12)',
                display: 'block',
              }}
            />
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                marginBottom: 4,
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  padding: '1px 10px',
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#FFFDF4',
                  background: 'linear-gradient(180deg, #FFB838 0%, #D95708 100%)',
                  border: '2px solid #1B0904',
                  borderRadius: 5,
                  textShadow: '0 1px 0 #3B1002',
                }}
              >
                {speaker}
              </span>
              {stepBadge && (
                <span
                  className="tabular"
                  style={{
                    display: 'inline-block',
                    padding: '1px 8px',
                    fontSize: 12,
                    fontWeight: 900,
                    color: '#3B1805',
                    background: '#FFE875',
                    border: '1.5px solid #8A500B',
                    borderRadius: 999,
                  }}
                >
                  {stepBadge}
                </span>
              )}
            </div>

            <div
              style={{
                fontSize: 14,
                fontWeight: 800,
                lineHeight: 1.48,
                color: '#2B1203',
              }}
            >
              {message}
            </div>

            {subHint && (
              <div
                style={{
                  marginTop: 3,
                  fontSize: 12,
                  fontWeight: 700,
                  lineHeight: 1.35,
                  color: '#6B3810',
                }}
              >
                {subHint}
              </div>
            )}

            {onAdvance && (
              <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="flash-btn-primary"
                  onClick={onAdvance}
                  style={{ padding: '5px 16px', fontSize: 13 }}
                >
                  {advanceLabel}
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          className="parchment-box"
          style={{
            position: 'absolute',
            top: 50,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: 452,
            width: 'max-content',
            padding: '5px 14px 5px 8px',
            borderRadius: 22,
            borderWidth: 2.5,
            display: 'flex',
            alignItems: 'center',
            gap: 9,
            pointerEvents: onAdvance ? 'auto' : 'none',
            background: 'linear-gradient(180deg, #FFF9E2 0%, #F7E1A3 62%, #E5C169 100%)',
            boxShadow:
              'inset 0 0 0 1.5px #B67422, inset 0 2px 0 rgba(255, 253, 232, 0.8), 0 3px 10px rgba(27, 9, 4, 0.42)',
            animation: 'fadeIn 160ms ease-out',
          }}
        >
          {/* 迷你小武微笑头像 */}
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              flexShrink: 0,
              overflow: 'hidden',
              background: 'radial-gradient(circle at 50% 35%, #FFEAA3, #E09128)',
              border: '2.2px solid #1B0904',
              boxShadow: 'inset 0 0 0 1.5px #FFF6C8, 0 1.5px 0 #1B0904',
            }}
          >
            <img
              src={assetUrl(getNpcAssetPath('xiaowu'))}
              alt={speaker}
              draggable={false}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: '50% 6%',
                transform: 'scale(1.12)',
                display: 'block',
              }}
            />
          </div>

          <span
            style={{
              display: 'inline-block',
              flexShrink: 0,
              padding: '1px 8px',
              fontSize: 12,
              fontWeight: 900,
              lineHeight: 1.25,
              color: '#FFFDF4',
              background: 'linear-gradient(180deg, #FFB838 0%, #D95708 100%)',
              border: '1.8px solid #1B0904',
              borderRadius: 5,
              textShadow: '0 1px 0 #3B1002',
            }}
          >
            {speaker}
          </span>

          <div
            style={{
              fontSize: 13,
              fontWeight: 800,
              lineHeight: 1.32,
              color: '#2B1203',
              minWidth: 0,
            }}
          >
            {message}
            {subHint && (
              <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 700, color: '#6B3810' }}>
                {subHint}
              </span>
            )}
          </div>

          {onAdvance && (
            <button
              type="button"
              className="flash-btn-primary"
              onClick={onAdvance}
              style={{ padding: '3px 12px', fontSize: 12, flexShrink: 0 }}
            >
              {advanceLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
