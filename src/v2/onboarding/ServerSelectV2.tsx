/**
 * Clean-Room V2 2.3 Server Select Stage (`server_select`).
 *
 * Faithful HD remaster of 2014 `7k7k_v1_01b_t010s_server_select.jpg`:
 *   - 2-column × 4-row grid of 8 hand-painted mahogany-gold chamfered server bars
 *     (`0001 源深镇` .. `0008 花冠鹿`), illuminating into luminous lavender-pearl when selected
 *   - Iconic crimson-gold triangle Pokéball (`ball_lit.png`) optically seated at exact
 *     left circular socket center (10.86% / 49.1%) + friend/quiet channel crests
 *   - Live online population stars pulled from `/api/channels/stats` with graceful fallback
 *   - One-click `快速进入` & double-click direct entry straight into 2.2 Loading Screen
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ServerChannelStat } from '../../../shared/protocol.ts';
import type { ServerDef } from '../../data/types.ts';
import { SERVERS } from '../../data/world.ts';
import { fetchChannelStats } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import { OnboardingHallShell } from './OnboardingChrome.tsx';

export interface ServerSelectV2Props {
  /** Trainer name shown subtly as current pilot */
  trainerName?: string;
  /** Pre-selected server code (e.g. '0004' or player's last server) */
  initialServerCode?: string;
  onSelectAndEnter: (server: ServerDef) => void;
  onBackToCharSelect: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

function starsFromOnlineCount(onlineCount: number, fallbackStars: number): number {
  if (!Number.isFinite(onlineCount) || onlineCount <= 0) return fallbackStars;
  if (onlineCount >= 60) return 4;
  if (onlineCount >= 24) return 3;
  if (onlineCount >= 6) return 2;
  return Math.max(1, fallbackStars);
}

export const ServerSelectV2: React.FC<ServerSelectV2Props> = ({
  trainerName,
  initialServerCode = '0004',
  onSelectAndEnter,
  onBackToCharSelect,
  onStageReady,
}) => {
  const [selectedCode, setSelectedCode] = useState<string>(() => {
    const match = SERVERS.find((s) => s.code === initialServerCode);
    return match ? match.code : SERVERS[0].code;
  });
  const [channelStats, setChannelStats] = useState<ReadonlyMap<string, ServerChannelStat>>(
    () => new Map(),
  );
  const [totalOnline, setTotalOnline] = useState<number | null>(null);

  useV2EscapeHatch('v2-server-esc', true, onBackToCharSelect, 42);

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

  const selectedServer = useMemo(
    () => SERVERS.find((s) => s.code === selectedCode) ?? SERVERS[0],
    [selectedCode],
  );

  const handleEnter = useCallback(
    (srv: ServerDef) => {
      try {
        audio.playSfx('badge');
      } catch {
        // ignore
      }
      onSelectAndEnter(srv);
    },
    [onSelectAndEnter],
  );

  const handlePickRow = useCallback((code: string) => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    setSelectedCode(code);
  }, []);

  return (
    <OnboardingHallShell
      screenId="server_select"
      heading="选择服务器"
      onStageReady={onStageReady}
      leftAction={
        <ActionPlateButton
          tone="bronze"
          size="sm"
          label="返回选角"
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onBackToCharSelect();
          }}
          dataAttrs={{ 'data-testid': 'v2-server-back' }}
        />
      }
      rightAction={
        <ActionPlateButton
          tone="gold"
          size="sm"
          label="快速进入"
          onClick={() => handleEnter(selectedServer)}
          dataAttrs={{ 'data-testid': 'v2-server-quick-enter' }}
        />
      }
    >
      <div className="v2-ob-server-stage">
        {trainerName && (
          <p className="v2-ob-server-pilot">
            当前训练师：<strong>{trainerName}</strong>
            {totalOnline !== null && totalOnline > 0 ? ` · 全岛在线 ${totalOnline} 人` : ''}
          </p>
        )}

        <div className="v2-ob-server-grid" role="listbox" aria-label="服务器频道列表">
          {SERVERS.map((srv) => {
            const isSelected = srv.code === selectedCode;
            const live = channelStats.get(srv.code);
            const starCount = live
              ? starsFromOnlineCount(live.onlineCount, srv.stars)
              : srv.stars;

            return (
              <button
                key={srv.code}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`v2-ob-server-bar${isSelected ? ' is-selected' : ''}`}
                data-testid={`v2-server-${srv.code}`}
                onClick={() => handlePickRow(srv.code)}
                onDoubleClick={() => handleEnter(srv)}
              >
                <img
                  src={assetUrl(
                    isSelected
                      ? './assets/v2/onboarding/server_bar_selected.png'
                      : './assets/v2/onboarding/server_bar_idle.png',
                  )}
                  alt=""
                  className="v2-ob-server-bar-bg"
                  aria-hidden="true"
                />

                {/* Left circular cradle emblem — optically locked to measured 10.86% / 49.1% */}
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
                  {srv.tag && <span className="v2-ob-server-tag">{srv.tag}</span>}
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

        <footer className="v2-ob-server-footer">
          <div className="v2-ob-server-legend">
            <span className="v2-ob-legend-item">
              <img
                src={assetUrl('./assets/v2/loading/ball_lit.png')}
                alt=""
                className="v2-ob-legend-icon"
                aria-hidden="true"
              />
              普通服务器
            </span>
            <span className="v2-ob-legend-item">
              <img
                src={assetUrl('./assets/v2/onboarding/icon_server_friend.png')}
                alt=""
                className="v2-ob-legend-icon"
                aria-hidden="true"
              />
              好友所在服
            </span>
            <span className="v2-ob-legend-item">
              <img
                src={assetUrl('./assets/v2/onboarding/icon_server_quiet.png')}
                alt=""
                className="v2-ob-legend-icon"
                aria-hidden="true"
              />
              安静频道
            </span>
            <span className="v2-ob-legend-item">
              <img
                src={assetUrl('./assets/v2/onboarding/icon_server_star.png')}
                alt=""
                className="v2-ob-legend-icon"
                aria-hidden="true"
              />
              在线热度
            </span>
          </div>

          <ActionPlateButton
            tone="sapphire"
            label="进入游戏"
            onClick={() => handleEnter(selectedServer)}
            dataAttrs={{ 'data-testid': 'v2-server-go' }}
          />
        </footer>
      </div>
    </OnboardingHallShell>
  );
};

export default ServerSelectV2;
