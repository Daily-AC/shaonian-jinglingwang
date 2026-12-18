/**
 * Clean-Room V2 2.3 Server Select Stage (`server_select`).
 *
 * Faithful HD remaster of 2014 `7k7k_v1_01b_t010s_server_select.jpg`:
 *   - 2-column × 4-row grid of 8 hand-painted mahogany-gold chamfered server bars
 *     (`0001 源深镇` .. `0008 花冠鹿`), illuminating into luminous lavender-pearl when selected
 *   - Iconic crimson-gold triangle Pokéball (`ball_lit.png`) optically seated at exact
 *     left circular socket center (10.86% / 49.1%) + friend/quiet channel crests
 *   - Live online population stars pulled from `/api/channels/stats` with graceful fallback
 *   - One-click `快速进入` & direct entry straight into 2.2 Loading Screen
 */

import React, { useCallback, useEffect, useState } from 'react';
import type { ServerChannelStat } from '../../../shared/protocol.ts';
import type { ServerDef } from '../../data/types.ts';
import { SERVERS } from '../../data/world.ts';
import { fetchChannelStats } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  OnboardingHallShell,
  SunnyBackButton,
  SunnyChevronAction,
} from './OnboardingChrome.tsx';

export interface ServerSelectV2Props {
  rowClassName: string;
  quickLabel: string;
  'aria-label': string;
  /** Trainer name shown subtly as current pilot */
  trainerName?: string;
  /** Trainer gender for accurate headshot medallion */
  playerGender?: 'boy' | 'girl';
  /** Last channel for an existing trainer, first channel for a new one. */
  initialServerCode?: string;
  onSelectAndEnter: (server: ServerDef) => void;
  onBackToCharSelect: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

function starsFromOnlineCount(onlineCount: number, fallbackStars: number): number {
  if (!Number.isFinite(onlineCount)) return fallbackStars;
  if (onlineCount >= 60) return 4;
  if (onlineCount >= 24) return 3;
  if (onlineCount >= 6) return 2;
  return 1;
}

export const ServerSelectV2: React.FC<ServerSelectV2Props> = ({
  trainerName,
  playerGender,
  rowClassName,
  quickLabel,
  'aria-label': enterLabel,
  initialServerCode,
  onSelectAndEnter,
  onBackToCharSelect,
  onStageReady,
}) => {
  const [quickServer, setQuickServer] = useState<ServerDef>(
    () => SERVERS.find(s => s.code === initialServerCode) ?? SERVERS[0],
  );
  const [channelStats, setChannelStats] = useState<ReadonlyMap<string, ServerChannelStat>>(
    () => new Map(),
  );
  const [totalOnline, setTotalOnline] = useState<number | null>(null);

  const [jumpCode, setJumpCode] = useState('');
  const [jumpError, setJumpError] = useState(false);
  const [entering, setEntering] = useState(false);
  useV2EscapeHatch('v2-server-esc', !entering, onBackToCharSelect, 42);

  useEffect(() => {
    let cancelled = false;
    void fetchChannelStats()
      .then((res) => {
        if (cancelled) return;
        const map = new Map<string, ServerChannelStat>();
        for (const ch of res.channels) {
          map.set(ch.code, ch);
        }
        setChannelStats(map);
        setTotalOnline(res.totalOnline);
      })
      .catch(() => {
        // Silently retain canonical server heat ratings when offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnter = useCallback(
    (srv: ServerDef) => {
      if (entering) return;
      setEntering(true);
      setQuickServer(srv);
      try {
        audio.playSfx('badge');
      } catch {
        // ignore
      }
      onSelectAndEnter(srv);
    },
    [entering, onSelectAndEnter],
  );

  const quickEnter = () => {
    const code = jumpCode.trim();
    const server = code ? SERVERS.find(s => s.code === code.padStart(4, '0')) : quickServer;
    if (server) handleEnter(server);
    else setJumpError(true);
  };

  return (
    <OnboardingHallShell
      screenId="server_select"
      heading="选择服务器"
      onStageReady={onStageReady}
      leftAction={
        <SunnyBackButton
          label="返回选角"
          disabled={entering}
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onBackToCharSelect();
          }}
          dataTestId="v2-server-back"
        />
      }
      rightAction={
        <SunnyChevronAction
          label={quickLabel}
          aria-label={enterLabel}
          disabled={entering}
          onClick={quickEnter}
          dataTestId="v2-server-quick-enter"
        />
      }
    >
      <div className="v2-ob-server-stage">
        {/* Top Winged Pilot & Recommended Quick-Launch Ribbon */}
        <div className="v2-ob-server-ribbon">
          <img
            src={assetUrl('./assets/v2/onboarding/sunny_party_ribbon.png')}
            alt=""
            className="v2-ob-server-ribbon-bg"
            aria-hidden="true"
          />
          <div className="v2-ob-server-ribbon-inner">
            <div className="v2-ob-server-pilot-left">
              {playerGender && (
                <span className="v2-ob-pilot-badge" aria-hidden="true">
                  <img
                    src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                    alt=""
                    className="v2-ob-pet-ring-bg"
                  />
                  <span className="v2-ob-pilot-avatar-mask">
                    <img
                      src={assetUrl(
                        playerGender === 'girl'
                          ? './assets/v2/onboarding/trainer_girl_v2.png'
                          : './assets/v2/onboarding/trainer_boy_v2.png',
                      )}
                      alt=""
                      className="v2-ob-pilot-avatar"
                    />
                  </span>
                </span>
              )}
              <span className="v2-ob-server-pilot">
                <strong>{trainerName ?? '趣丸岛'}</strong>
                {totalOnline !== null ? ` · 全岛 ${totalOnline} 人在线` : ' · 选择冒险频道'}
              </span>
            </div>
          </div>
        </div>

        <div className="v2-ob-server-grid" role="listbox" aria-label="服务器频道列表">
          {SERVERS.map((srv) => {
            const isHighlighted = srv.code === quickServer.code;
            const live = channelStats.get(srv.code);
            const starCount = live
              ? starsFromOnlineCount(live.onlineCount, srv.stars)
              : srv.stars;

            return (
              <button
                key={srv.code}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                disabled={entering}
                className={`${rowClassName} v2-ob-server-bar${isHighlighted ? ' is-selected' : ''}`}
                data-testid={`v2-server-${srv.code}`}
                onFocus={() => { setQuickServer(srv); setJumpCode(''); setJumpError(false); }}
                onClick={() => handleEnter(srv)}
              >
                <img
                  src={assetUrl(
                    isHighlighted
                      ? './assets/v2/onboarding/sunny_server_hot.png'
                      : './assets/v2/onboarding/sunny_server_idle.png',
                  )}
                  alt=""
                  className="v2-ob-server-bar-bg"
                  aria-hidden="true"
                />

                {/* Left circular cradle emblem — optically locked to measured 10.58% / 49.55% */}
                <span className="v2-ob-server-orb-slot" aria-hidden="true">
                  <img
                    src={assetUrl('./assets/v2/loading/ball_lit.png')}
                    alt=""
                    className="v2-ob-server-orb"
                  />
                  {srv.kind === 'friend' && (
                    <img
                      src={assetUrl('./assets/v2/onboarding/icon_server_friend.png')}
                      alt=""
                      className="v2-ob-server-kind-badge"
                    />
                  )}
                  {srv.kind === 'quiet' && (
                    <img
                      src={assetUrl('./assets/v2/onboarding/icon_server_quiet.png')}
                      alt=""
                      className="v2-ob-server-kind-badge"
                    />
                  )}
                </span>

                <span className="v2-ob-server-label">
                  <span className="v2-ob-server-code">{srv.code}</span>
                  <span className="v2-ob-server-name">{srv.name}</span>
                  <span className="v2-ob-server-tag">{live ? `${live.onlineCount} 人` : srv.tag}</span>
                </span>

                <span
                  className="v2-ob-server-stars"
                  aria-label={`当前热度 ${starCount} 星`}
                >
                  {Array.from({ length: starCount }, (_, i) => (
                    <img
                      key={i}
                      src={assetUrl('./assets/v2/onboarding/icon_server_star.png')}
                      alt=""
                      className="v2-ob-server-star-img"
                      aria-hidden="true"
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        <form className="v2-ob-jump" onSubmit={(e) => { e.preventDefault(); quickEnter(); }}>
          <label htmlFor="v2-jump-code">{jumpError ? '请输入 1 到 8' : '服号'}</label>
          <input
            id="v2-jump-code"
            type="tel"
            inputMode="numeric"
            aria-label="服号"
            maxLength={4}
            value={jumpCode}
            placeholder={quickServer.code}
            disabled={entering}
            onChange={(e) => { setJumpCode(e.target.value); setJumpError(false); }}
          />
          <button type="submit" disabled={entering}>跳转</button>
        </form>

        {/* Cheering Mascot Companions flanking the bottom sunlit plaza */}
        <img
          src={assetUrl('./assets/sprites/boboxiong.png')}
          alt=""
          className="v2-ob-server-mascot v2-ob-server-mascot--left"
          aria-hidden="true"
        />
        <img
          src={assetUrl('./assets/sprites/huoxintu.png')}
          alt=""
          className="v2-ob-server-mascot v2-ob-server-mascot--right"
          aria-hidden="true"
        />
      </div>
    </OnboardingHallShell>
  );
};

export default ServerSelectV2;
