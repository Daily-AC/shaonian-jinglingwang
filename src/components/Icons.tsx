import React from 'react';

export type HandPaintedIconName =
  | 'soundOn'
  | 'soundOff'
  | 'eyeAll'
  | 'eyeSelf'
  | 'eyeNone'
  | 'megaphone'
  | 'mailbox'
  | 'feedbackQuill'
  | 'gear'
  | 'fullscreenEnter'
  | 'fullscreenExit'
  | 'sun'
  | 'clearBreeze'
  | 'rain'
  | 'snow'
  | 'moon'
  | 'sandstorm'
  | 'calendar'
  | 'flame'
  | 'sunrise'
  | 'sparkle'
  | 'keyboard'
  | 'refresh'
  | 'exportScroll'
  | 'exitDoor'
  | 'backpack'
  | 'drawerHome'
  | 'chevronDown'
  | 'warningSign'
  | 'cloudSync'
  | 'trophy'
  | 'book'
  | 'heart'
  | 'shield'
  | 'sword'
  | 'boot'
  | 'star'
  | 'check'
  | 'close';

export interface HandPaintedIconProps {
  name: HandPaintedIconName;
  size?: number;
  color?: string;
  className?: string;
  style?: React.CSSProperties;
}

const INK = '#1E0B03';

export const HandPaintedIcon: React.FC<HandPaintedIconProps> = ({
  name,
  size = 18,
  color,
  className,
  style,
}) => {
  const renderGlyph = (): React.ReactNode => {
    switch (name) {
      case 'soundOn':
        return (
          <>
            <path d="M4 9.5H8L13.5 5V19L8 14.5H4Z" fill={color ?? '#FFE484'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M5.5 10.5H8.5L12.5 7.2V11.5H5.5Z" fill="#FFF8D2" opacity="0.55" />
            <path d="M16.2 8.5C17.6 9.8 17.6 14.2 16.2 15.5" fill="none" stroke={color ?? '#FFE484'} strokeWidth="2.2" strokeLinecap="round" />
            <path d="M19 6.2C21.4 8.8 21.4 15.2 19 17.8" fill="none" stroke={color ?? '#FFE484'} strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'soundOff':
        return (
          <>
            <path d="M4 9.5H8L13.5 5V19L8 14.5H4Z" fill={color ?? '#CBD5E1'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M16.5 9L21 15M21 9L16.5 15" stroke="#FF5A4E" strokeWidth="2.4" strokeLinecap="round" />
          </>
        );
      case 'eyeAll':
        return (
          <>
            <circle cx="9" cy="8.5" r="3" fill={color ?? '#FFE49E'} stroke={INK} strokeWidth="2" />
            <path d="M3.5 18C3.5 14.8 6 13 9 13C12 13 14.5 14.8 14.5 18Z" fill="#F5B82E" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
            <circle cx="16.5" cy="9.5" r="2.5" fill="#7CE8FF" stroke={INK} strokeWidth="1.9" />
            <path d="M13.5 18H21C21 15.5 19 14 16.5 14" fill="#38BDF8" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'eyeSelf':
        return (
          <>
            <path d="M2.5 12C5 7.5 8.5 5.5 12 5.5C15.5 5.5 19 7.5 21.5 12C19 16.5 15.5 18.5 12 18.5C8.5 18.5 5 16.5 2.5 12Z" fill={color ?? '#FFF6D4'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="3.6" fill="#38BDF8" stroke={INK} strokeWidth="2" />
            <circle cx="11" cy="10.8" r="1.2" fill="#FFFFFF" />
          </>
        );
      case 'eyeNone':
        return (
          <>
            <path d="M3 12C5.5 8 8.8 6 12 6C15.2 6 18.5 8 21 12C18.5 16 15.2 18 12 18C8.8 18 5.5 16 3 12Z" fill="#CBD5E1" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="3" fill="#64748B" stroke={INK} strokeWidth="1.8" />
            <path d="M4 19L20 5" stroke="#FF5A4E" strokeWidth="2.4" strokeLinecap="round" />
          </>
        );
      case 'megaphone':
        return (
          <>
            <path d="M4 10.5H8.5L17.5 5.5V18.5L8.5 13.5H4Z" fill={color ?? '#FFD34F'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M7.5 14L9 19.5H11.5L10.2 14" fill="#C26B10" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
            <path d="M19.5 9.5C21 10.8 21 13.2 19.5 14.5" fill="none" stroke="#FFF4B0" strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'mailbox':
        return (
          <>
            <rect x="3" y="5.5" width="18" height="13" rx="3" fill={color ?? '#FFF4C8'} stroke={INK} strokeWidth="2.2" />
            <path d="M3.5 6.5L12 13L20.5 6.5" fill="#F5B82E" stroke={INK} strokeWidth="2.1" strokeLinejoin="round" />
            <circle cx="18.2" cy="6.2" r="2.5" fill="#FF5A4E" stroke={INK} strokeWidth="1.6" />
          </>
        );
      case 'feedbackQuill':
        return (
          <>
            <path
              d="M4.2 5.2H19.8C20.9 5.2 21.6 6 21.6 7.1V15.3C21.6 16.4 20.9 17.2 19.8 17.2H10.5L6.2 20.6V17.2H4.2C3.1 17.2 2.4 16.4 2.4 15.3V7.1C2.4 6 3.1 5.2 4.2 5.2Z"
              fill={color ?? '#FFF6D8'}
              stroke={INK}
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            <path d="M6.8 9.6H15.2M6.8 13H12.2" stroke={INK} strokeWidth="2" strokeLinecap="round" />
            <path d="M14.5 14.5L19.6 9.4L21.4 11.2L16.3 16.3L14 16.8Z" fill="#FFD34F" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          </>
        );
      case 'gear':
        return (
          <>
            <path d="M10.4 3H13.6L14.2 5.4C15 5.7 15.7 6.1 16.3 6.7L18.6 5.8L20.2 8.6L18.3 10.3C18.5 11.4 18.5 12.6 18.3 13.7L20.2 15.4L18.6 18.2L16.3 17.3C15.7 17.9 15 18.3 14.2 18.6L13.6 21H10.4L9.8 18.6C9 18.3 8.3 17.9 7.7 17.3L5.4 18.2L3.8 15.4L5.7 13.7C5.5 12.6 5.5 11.4 5.7 10.3L3.8 8.6L5.4 5.8L7.7 6.7C8.3 6.1 9 5.7 9.8 5.4Z" fill={color ?? '#E5A84B'} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="3.4" fill="#FFF6D4" stroke={INK} strokeWidth="2" />
          </>
        );
      case 'fullscreenEnter':
        return (
          <>
            <path d="M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15" fill="none" stroke={color ?? '#FFE878'} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'fullscreenExit':
        return (
          <>
            <path d="M9 4V9H4M15 4V9H20M20 15H15V20M4 15H9V20" fill="none" stroke={color ?? '#FFE878'} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'sun':
        return (
          <>
            <circle cx="12" cy="12" r="5" fill="#FFE14D" stroke={INK} strokeWidth="2.2" />
            <path d="M9.5 10A2.5 2.5 0 0 1 13 9" fill="none" stroke="#FFFCE8" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M12 2.5V5M12 19V21.5M2.5 12H5M19 12H21.5M5.2 5.2L7 7M17 17L18.8 18.8M18.8 5.2L17 7M7 17L5.2 18.8" stroke="#FFD34F" strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'clearBreeze':
        return (
          <>
            <circle cx="8.5" cy="9" r="3.5" fill="#FFE14D" stroke={INK} strokeWidth="2" />
            <path d="M4 15H16.5C18.5 15 19.5 13.8 19.5 12.5C19.5 11.2 18.5 10.2 17.2 10.2C16.2 10.2 15.5 10.8 15.3 11.5" fill="none" stroke="#FFFDF2" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M6 18.5H14.5C16 18.5 17 19.3 17 20.3" fill="none" stroke="#BAE6FD" strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'rain':
        return (
          <>
            <path d="M6.5 14H17.5C19.4 14 20.8 12.6 20.8 10.8C20.8 9.1 19.5 7.8 17.8 7.6C17.2 5 14.9 3.5 12.3 3.5C9.5 3.5 7.2 5.4 6.7 8C4.8 8.3 3.5 9.8 3.5 11.6C3.5 13 4.8 14 6.5 14Z" fill="#BAE6FD" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M8 16.5L6.8 20M12.5 16.5L11.3 20M17 16.5L15.8 20" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'snow':
        return (
          <>
            <path d="M12 3V21M4.2 7.5L19.8 16.5M19.8 7.5L4.2 16.5" stroke="#E0F7FF" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2.6" fill="#7CEEFF" stroke={INK} strokeWidth="1.6" />
          </>
        );
      case 'moon':
        return (
          <>
            <path d="M15.5 4.2C10.5 4.6 6.8 8.8 7.2 13.8C7.6 17.8 11 20.6 15.2 20.4C17.2 20.3 18.8 19.6 20 18.4C16.2 18.8 12.8 16.2 12.4 12.4C12 9 13.5 6 15.5 4.2Z" fill="#FFE866" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <circle cx="17.5" cy="7.5" r="1.4" fill="#FFFDE0" />
          </>
        );
      case 'sandstorm':
        return (
          <>
            <path d="M3.5 9H16.5C18.5 9 19.8 7.8 19.8 6.4C19.8 5 18.6 4 17.2 4C16 4 15.1 4.7 14.9 5.5" fill="none" stroke="#FDE68A" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M5 13.5H19C20.5 13.5 21.4 14.5 21.4 15.8C21.4 17 20.4 18 19 18" fill="none" stroke="#F59E0B" strokeWidth="2.3" strokeLinecap="round" />
            <circle cx="6.5" cy="17.5" r="1.4" fill="#FDE68A" />
            <circle cx="11.5" cy="18.2" r="1.4" fill="#FDE68A" />
          </>
        );
      case 'calendar':
        return (
          <>
            <rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="#FFF7DF" stroke={INK} strokeWidth="2.2" />
            <path d="M3.5 9.5H20.5V7.5C20.5 6 19.5 5 18 5H6C4.5 5 3.5 6 3.5 7.5Z" fill="#E85A34" stroke={INK} strokeWidth="2" />
            <path d="M8 3V6.5M16 3V6.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="9" cy="14" r="1.4" fill="#C26B10" />
            <circle cx="15" cy="14" r="1.4" fill="#C26B10" />
          </>
        );
      case 'flame':
        return (
          <>
            <path d="M12.5 2.5C15.5 6.5 18.5 9.5 18.5 14C18.5 17.8 15.6 20.8 12 20.8C8.4 20.8 5.5 17.8 5.5 14C5.5 10.6 7.8 8.2 9.2 6.8C9.6 9 11 9.8 11.4 8.2C11.8 6.4 11.8 4.4 12.5 2.5Z" fill="#FF7A24" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M12 12C13.6 13.4 14.4 14.8 14.4 16.5C14.4 18 13.3 19.2 12 19.2C10.7 19.2 9.6 18 9.6 16.5C9.6 15.1 10.6 13.8 12 12Z" fill="#FFE66D" />
          </>
        );
      case 'sunrise':
        return (
          <>
            <path d="M6 16A6 6 0 0 1 18 16" fill="#FFD34F" stroke={INK} strokeWidth="2.2" />
            <path d="M3 16.5H21M6 20H18M12 4V7.5M5.5 8.5L7.5 10.5M18.5 8.5L16.5 10.5" stroke="#FFE484" strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'sparkle':
        return (
          <>
            <path d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7Z" fill={color ?? '#FFE866'} stroke={INK} strokeWidth="2.1" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="2" fill="#FFFDF2" />
          </>
        );
      case 'keyboard':
        return (
          <>
            <rect x="2.5" y="6" width="19" height="12" rx="2.5" fill={color ?? '#F6E2AD'} stroke={INK} strokeWidth="2.2" />
            <path d="M6 10H8M11 10H13M16 10H18M6.5 14H17.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'refresh':
        return (
          <>
            <path d="M18.5 8.5A7.2 7.2 0 0 0 5.8 7.5M5.5 15.5A7.2 7.2 0 0 0 18.2 16.5" fill="none" stroke={color ?? '#FFE484'} strokeWidth="2.4" strokeLinecap="round" />
            <polygon points="19.5,4 19.5,10 14,9.5" fill={color ?? '#FFE484'} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          </>
        );
      case 'exportScroll':
        return (
          <>
            <rect x="5" y="4" width="14" height="16" rx="2.5" fill="#FFF7DF" stroke={INK} strokeWidth="2.2" />
            <path d="M12 15V8M9 10.5L12 7.5L15 10.5" fill="none" stroke="#C26B10" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'exitDoor':
        return (
          <>
            <rect x="4" y="3.5" width="10" height="17" rx="2" fill="#C26B10" stroke={INK} strokeWidth="2.2" />
            <path d="M13 12H20.5M17.5 9L20.5 12L17.5 15" fill="none" stroke="#FFE484" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'backpack':
        return (
          <>
            <path d="M8 7V5.5C8 4.1 9.1 3 10.5 3H13.5C14.9 3 16 4.1 16 5.5V7" fill="none" stroke={INK} strokeWidth="2.2" />
            <rect x="5" y="6.5" width="14" height="14" rx="4" fill="#D97A28" stroke={INK} strokeWidth="2.2" />
            <rect x="7.5" y="12" width="9" height="5.5" rx="2" fill="#FFE484" stroke={INK} strokeWidth="1.8" />
          </>
        );
      case 'drawerHome':
        return (
          <>
            <rect x="3.5" y="7" width="17" height="13" rx="3" fill="#C6742A" stroke={INK} strokeWidth="2.2" />
            <path d="M3.5 11.5H20.5" stroke={INK} strokeWidth="2.2" />
            <path d="M8.5 7V5C8.5 4 9.5 3.2 10.5 3.2H13.5C14.5 3.2 15.5 4 15.5 5V7" fill="none" stroke={INK} strokeWidth="2.2" />
            <rect x="10" y="9.8" width="4" height="3.6" rx="1" fill="#FFE866" stroke={INK} strokeWidth="1.6" />
          </>
        );
      case 'chevronDown':
        return (
          <path d="M6 9L12 15L18 9" fill="none" stroke={color ?? INK} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        );
      case 'warningSign':
        return (
          <>
            <polygon points="12,3.5 21.5,19.5 2.5,19.5" fill={color ?? '#FACC15'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M12 9.5V14" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="12" cy="16.8" r="1.2" fill={INK} />
          </>
        );
      case 'cloudSync':
        return (
          <>
            <path d="M6.5 16.5H17.5C19.4 16.5 20.8 15.1 20.8 13.3C20.8 11.6 19.5 10.3 17.8 10.1C17.2 7.5 14.9 6 12.3 6C9.5 6 7.2 7.9 6.7 10.5C4.8 10.8 3.5 12.3 3.5 14.1C3.5 15.5 4.8 16.5 6.5 16.5Z" fill={color ?? '#FCD34D'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M9.5 12.5L12 10L14.5 12.5M12 10V15" fill="none" stroke={INK} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'trophy':
        return (
          <>
            <path d="M7 4H17V9.5C17 12.5 14.8 14.5 12 14.5C9.2 14.5 7 12.5 7 9.5Z" fill="#FFE14D" stroke={INK} strokeWidth="2.2" />
            <path d="M7 5.5H4.5C4 8.5 5 10.5 7 10.5M17 5.5H19.5C20 8.5 19 10.5 17 10.5" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
            <path d="M12 14.5V18M8.5 19.5H15.5" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
          </>
        );
      case 'book':
        return (
          <>
            <path d="M4 5.5C7 4.5 10 5 12 6.5C14 5 17 4.5 20 5.5V18.5C17 17.5 14 18 12 19.5C10 18 7 17.5 4 18.5Z" fill="#FFF7DF" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M12 6.5V19.5" stroke={INK} strokeWidth="2" />
          </>
        );
      case 'heart':
        return (
          <>
            <path d="M12 20C12 20 3.5 14.4 3.5 8.8C3.5 6 5.7 4 8.3 4C10 4 11.3 4.9 12 6.1C12.7 4.9 14 4 15.7 4C18.3 4 20.5 6 20.5 8.8C20.5 14.4 12 20 12 20Z" fill={color ?? '#FF5478'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <circle cx="8" cy="8" r="1.5" fill="#FFD4E0" />
          </>
        );
      case 'shield':
        return (
          <>
            <path d="M12 3L19.5 6V11.5C19.5 16 16.2 19.4 12 21C7.8 19.4 4.5 16 4.5 11.5V6Z" fill={color ?? '#64D8FF'} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M12 5.2V18.5" stroke="#FFFDF2" strokeWidth="1.6" opacity="0.65" />
          </>
        );
      case 'sword':
        return (
          <>
            <path d="M18.5 3.5L13 6L6.5 14.5L9.5 17.5L18 11Z" fill="#E2E8F0" stroke={INK} strokeWidth="2.1" strokeLinejoin="round" />
            <path d="M5 14L10 19M4 20L7.5 16.5" stroke="#F5B82E" strokeWidth="2.4" strokeLinecap="round" />
          </>
        );
      case 'boot':
        return (
          <>
            <path d="M7 4H13V13L19 15.5V19.5H5.5V13.5L7 12Z" fill="#8CE83A" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M15 7L18.5 5.5M15.5 10L19 9.5" stroke="#FFFDF2" strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'star':
        return (
          <polygon
            points="12,3 14.8,8.7 21,9.6 16.5,14 17.6,20.2 12,17.2 6.4,20.2 7.5,14 3,9.6 9.2,8.7"
            fill={color ?? '#FFE14D'}
            stroke={INK}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
        );
      case 'check':
        return (
          <path d="M4.5 12.5L9.5 17.5L19.5 6.5" fill="none" stroke={color ?? '#4ADE80'} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        );
      case 'close':
        return (
          <path d="M5.5 5.5L18.5 18.5M18.5 5.5L5.5 18.5" fill="none" stroke={color ?? INK} strokeWidth="2.8" strokeLinecap="round" />
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
    >
      {renderGlyph()}
    </svg>
  );
};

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
 * Sunny Ghibli 暖金发光 6 维能力雷达图（直接融入羊皮纸底，大字号 + 顶点可点选/悬停）
 */
export const StatRadarChart: React.FC<{
  ratios: { hp: number; atk: number; def: number; spatk: number; spdef: number; spd: number };
  values?: { hp: number; atk: number; def: number; spatk: number; spdef: number; spd: number };
  size?: number;
  activeKey?: 'hp' | 'atk' | 'def' | 'spatk' | 'spdef' | 'spd' | null;
  onSelectAxis?: (key: 'hp' | 'atk' | 'def' | 'spatk' | 'spdef' | 'spd' | null) => void;
  variant?: 'ghibli' | 'dark';
}> = ({ ratios, values, size = 278, activeKey = null, onSelectAxis, variant = 'ghibli' }) => {
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.295;
  const isGhibli = variant === 'ghibli';
  const axes: { key: keyof typeof ratios; label: string; angle: number }[] = [
    { key: 'hp', label: '体力', angle: -90 },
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
    .map((a) => pt(a.angle, Math.max(0.18, Math.min(1, ratios[a.key] ?? 0.5))).join(','))
    .join(' ');
  const gradId = isGhibli ? 'radarFillAmber' : 'radarFillBlue';

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ display: 'block', margin: '0 auto', overflow: 'visible' }}
    >
      <defs>
        <radialGradient id="radarFillAmber" cx="50%" cy="46%" r="58%">
          <stop offset="0%" stopColor="#FFF08A" stopOpacity="0.88" />
          <stop offset="55%" stopColor="#FFA726" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#E65100" stopOpacity="0.58" />
        </radialGradient>
        <radialGradient id="radarFillBlue" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#60B8FF" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#1255A6" stopOpacity="0.65" />
        </radialGradient>
        <radialGradient id="radarRingGlow" cx="50%" cy="50%" r="54%">
          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
        </radialGradient>
      </defs>
      {isGhibli && <circle cx={cx} cy={cy} r={r * 1.16} fill="url(#radarRingGlow)" />}
      {[0.33, 0.66, 1].map((s, idx) => (
        <polygon
          key={s}
          points={hexPath(s)}
          fill={
            idx === 2
              ? isGhibli
                ? 'rgba(138, 74, 24, 0.14)'
                : 'rgba(24, 9, 4, 0.55)'
              : 'none'
          }
          stroke={
            idx === 2
              ? isGhibli
                ? '#C97B18'
                : '#F9C94A'
              : isGhibli
                ? 'rgba(142, 74, 32, 0.34)'
                : 'rgba(249, 201, 74, 0.34)'
          }
          strokeWidth={idx === 2 ? 2.6 : 1.3}
        />
      ))}
      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return (
          <line
            key={a.key}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke={isGhibli ? 'rgba(142, 74, 32, 0.38)' : 'rgba(249, 201, 74, 0.45)'}
            strokeWidth="1.4"
          />
        );
      })}
      <polygon
        points={dataPath}
        fill={`url(#${gradId})`}
        stroke={isGhibli ? '#D96208' : '#7CE3FF'}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {axes.map((a) => {
        const [dx, dy] = pt(a.angle, Math.max(0.18, Math.min(1, ratios[a.key] ?? 0.5)));
        const [lx, ly] = pt(a.angle, 1.37);
        const val = values ? values[a.key] : undefined;
        const isActive = activeKey === a.key;
        const boxW = val !== undefined ? 58 : 48;
        const boxH = val !== undefined ? 38 : 24;
        return (
          <g
            key={a.key}
            style={{ cursor: onSelectAxis ? 'pointer' : 'default' }}
            onMouseEnter={onSelectAxis ? () => onSelectAxis(a.key) : undefined}
            onMouseLeave={onSelectAxis ? () => onSelectAxis(null) : undefined}
            onClick={onSelectAxis ? () => onSelectAxis(isActive ? null : a.key) : undefined}
          >
            <circle
              cx={dx}
              cy={dy}
              r={isActive ? 5.5 : 4.2}
              fill={isGhibli ? '#FFFBE0' : '#CFF4FF'}
              stroke={isGhibli ? '#B44304' : '#0C4A6E'}
              strokeWidth="2"
            />
            <rect
              x={lx - boxW / 2}
              y={ly - boxH / 2}
              width={boxW}
              height={boxH}
              rx={8}
              fill={
                isActive
                  ? '#FDE047'
                  : isGhibli
                    ? '#FFF9E8'
                    : '#36160B'
              }
              stroke={isActive ? '#7C2D12' : isGhibli ? '#8E4A20' : '#D98A1A'}
              strokeWidth={isActive ? 2.4 : 1.8}
            />
            <text
              x={lx}
              y={val !== undefined ? ly - 3 : ly + 5}
              textAnchor="middle"
              fontSize="13"
              fontWeight="900"
              fill={isGhibli ? '#5C2A0E' : '#FFE699'}
            >
              {a.label}
            </text>
            {val !== undefined && (
              <text
                x={lx}
                y={ly + 14}
                textAnchor="middle"
                fontSize="14.5"
                fontWeight="900"
                fill={isGhibli ? '#B44304' : '#7CE3FF'}
              >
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
  const map: Record<string, { label: string; bg: string; icon: HandPaintedIconName }> = {
    sunny: { label: '晴朗', bg: '#F59E0B', icon: 'sun' },
    clear: { label: '微风', bg: '#38BDF8', icon: 'clearBreeze' },
    rain: { label: '雨天', bg: '#2563EB', icon: 'rain' },
    snow: { label: '飘雪', bg: '#06B6D4', icon: 'snow' },
    moon: { label: '夜月', bg: '#6366F1', icon: 'moon' },
    sand: { label: '沙暴', bg: '#B45309', icon: 'sandstorm' },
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
      <HandPaintedIcon name={info.icon} size={Math.round(size * 0.56)} />
    </div>
  );
};
