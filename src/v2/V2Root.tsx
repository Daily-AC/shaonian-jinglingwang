/**
 * Clean-Room V2 Application Root (`?v2=1`).
 *
 * Strictly isolated from V1 UI components and V1 CSS (enforced by ESLint).
 * Phase 0 mounts the PixiJS v8 + GSAP optical-alignment & degradation workbench;
 * Phases 1..7 will mount each completed screen inside this root sequentially.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Container, Graphics, Sprite } from 'pixi.js';
import {
  createV2PixiStage,
  getV2TextureCacheSize,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from './runtime/pixiApp.ts';
import {
  createV2Timeline,
  getV2QualityState,
  initV2QualityManager,
  setV2QualityPreference,
  setV2ReducedMotionPref,
  subscribeV2Quality,
  type V2QualityPreference,
  type V2QualityState,
} from './runtime/qualityManager.ts';
import {
  getAnchorCatalogCount,
  resolveSpritePlacement,
} from './runtime/spriteAnchors.ts';
import { V2SystemGuards, type V2SystemGuardState } from './system/V2SystemGuards.tsx';
import './v2-base.css';

const STAGE_W = 1280;
const STAGE_H = 720;

const SHOWCASE_SPRITES: ReadonlyArray<{ id: string; label: string; path: string; flipX?: boolean }> = [
  { id: 'huobaotu_shiny', label: '火爆兔（异色）', path: './assets/sprites/huobaotu_shiny.png' },
  { id: 'caojingshou', label: '草晶兽', path: './assets/sprites/caojingshou.png' },
  { id: 'xialulu', label: '夏鲁鲁（飞行）', path: './assets/sprites/xialulu.png', flipX: true },
  { id: 'mandouxiongmao', label: '蛮斗熊猫', path: './assets/sprites/mandouxiongmao.png', flipX: true },
];

export const V2Root: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [stageScale, setStageScale] = useState(1);
  const [backend, setBackend] = useState<V2RendererBackend>('webgl');
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [showOverlayGuides, setShowOverlayGuides] = useState(true);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [guard, setGuard] = useState<V2SystemGuardState>({ kind: 'none' });
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [lazyMsg, setLazyMsg] = useState<string | null>(null);
  const [duelVisible, setDuelVisible] = useState(false);

  const anchorCount = useMemo(() => getAnchorCatalogCount(), []);

  useEffect(() => {
    initV2QualityManager();
    return subscribeV2Quality(setQuality);
  }, []);

  // Responsive 16:9 viewport fit (letterboxed cleanly without clipping)
  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth || STAGE_W;
      const vh = window.innerHeight || STAGE_H;
      setStageScale(Math.max(0.25, Math.min(vw / STAGE_W, vh / STAGE_H)));
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  // Mount live PixiJS v8 stage + GSAP optical-anchor verification demo
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    let stageHandle: V2PixiStageHandle | null = null;
    const timelines: Array<gsap.core.Timeline> = [];

    const boot = async () => {
      const handle = await createV2PixiStage(host, {
        width: STAGE_W,
        height: STAGE_H,
        backgroundColor: 0x0f1626,
        backgroundAlpha: 1,
      });
      if (cancelled) {
        handle.destroy();
        return;
      }
      stageHandle = handle;
      setBackend(handle.backend);

      const app = handle.app;
      if (!app) return;

      const root = new Container();
      app.stage.addChild(root);

      // Clean ground baseline grid for optical verification
      const bg = new Graphics();
      const groundY = 472;
      bg.rect(0, 0, STAGE_W, STAGE_H).fill(0x0f1626);
      bg.rect(0, groundY, STAGE_W, STAGE_H - groundY).fill(0x141d31);
      bg.moveTo(48, groundY).lineTo(STAGE_W - 48, groundY).stroke({ width: 2, color: 0x3b82f6, alpha: 0.45 });
      root.addChild(bg);

      const xSlots = [220, 500, 790, 1060];

      for (let i = 0; i < SHOWCASE_SPRITES.length; i += 1) {
        const spec = SHOWCASE_SPRITES[i]!;
        const gx = xSlots[i]!;
        const tex = await loadV2Texture(spec.path);
        if (cancelled || !tex) continue;

        const placement = resolveSpritePlacement(spec.path, gx, groundY, 210, Boolean(spec.flipX));

        // 1. Ground contact shadow aligned precisely to feetAnchor & groundContactWidth
        const shadow = new Graphics();
        shadow.ellipse(gx, groundY, placement.shadowRx, placement.shadowRy).fill({
          color: 0x03060c,
          alpha: 0.58,
        });
        if (showOverlayGuides) {
          shadow.ellipse(gx, groundY, placement.shadowRx, placement.shadowRy).stroke({
            width: 1.5,
            color: 0x4ade80,
            alpha: 0.85,
          });
        }
        root.addChild(shadow);

        // 2. Sprite pivoted on exact feetAnchor
        const sprite = new Sprite(tex);
        sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
        sprite.position.set(gx, groundY);
        const scaleX = (placement.drawWidth / Math.max(1, tex.width)) * (spec.flipX ? -1 : 1);
        const scaleY = placement.drawHeight / Math.max(1, tex.height);
        sprite.scale.set(scaleX, scaleY);
        root.addChild(sprite);

        // Gentle GSAP breathing anchored at the feet (feet stay glued to ground!)
        const breathTl = createV2Timeline({ repeat: -1, yoyo: true });
        breathTl.to(sprite.scale, {
          y: scaleY * 1.028,
          x: scaleX * 0.985,
          duration: 1.45 + i * 0.14,
          ease: 'sine.inOut',
        });
        timelines.push(breathTl);

        // 3. Optical core crosshair (red/gold) + feet dot (lime) + optional GSAP impact pulse
        if (showOverlayGuides) {
          const guide = new Graphics();
          guide.circle(gx, groundY, 4.5).fill(0x4ade80).stroke({ width: 1.5, color: 0x051a0d });
          const ox = placement.opticalX;
          const oy = placement.opticalY;
          guide
            .moveTo(ox - 12, oy)
            .lineTo(ox + 12, oy)
            .moveTo(ox, oy - 12)
            .lineTo(ox, oy + 12)
            .stroke({ width: 2, color: 0xfacc15, alpha: 0.95 });
          guide.circle(ox, oy, 4.5).fill(0xef4444).stroke({ width: 1.5, color: 0xffffff });
          root.addChild(guide);

          if (pulseSeq > 0) {
            const ring = new Graphics();
            ring.circle(0, 0, 26).stroke({ width: 3, color: 0xfde047, alpha: 0.95 });
            ring.position.set(ox, oy);
            ring.scale.set(0.25);
            root.addChild(ring);

            const hitTl = createV2Timeline();
            hitTl
              .to(ring.scale, { x: 2.1, y: 2.1, duration: 0.36, ease: 'power2.out' }, 0)
              .to(ring, { alpha: 0, duration: 0.36, ease: 'power2.out' }, 0)
              .to(
                sprite,
                { x: gx + (spec.flipX ? 14 : -14), duration: 0.08, ease: 'power2.out', yoyo: true, repeat: 1 },
                0,
              );
            timelines.push(hitTl);
          }
        }
      }

      // Expose clean diagnostics on window for automated Phase 0 checks
      (window as unknown as Record<string, unknown>).__SNJLW_V2__ = {
        phase: '0',
        backend: handle.backend,
        anchorCount,
        textureCacheSize: getV2TextureCacheSize(),
        quality: getV2QualityState(),
      };
    };

    void boot();

    return () => {
      cancelled = true;
      for (const tl of timelines) tl.kill();
      stageHandle?.destroy();
    };
  }, [anchorCount, quality.tier, quality.reducedMotionActive, showOverlayGuides, pulseSeq]);

  const qualityOptions: ReadonlyArray<{ id: V2QualityPreference; label: string }> = [
    { id: 'auto', label: '自动画质' },
    { id: 'high', label: '高配' },
    { id: 'medium', label: '中配' },
    { id: 'low', label: '低配省电' },
  ];

  return (
    <div className="v2-viewport" data-v2-root="1">
      <div
        className="v2-stage"
        style={{ transform: `scale(${stageScale})` }}
        aria-label="少年精灵王 V2 纯净舞台"
      >
        <div ref={hostRef} className="v2-pixi-host" />

        <div className="v2-bench-bar">
          <div className="v2-bench-chip">
            <span>V2 Clean-Room 底座（Phase 0）</span>
            <span className="v2-bench-metrics">
              渲染: {backend.toUpperCase()} · 光学锚点: {anchorCount} 张 · 档位: {quality.tier.toUpperCase()}
            </span>
          </div>
          <div className="v2-bench-chip">
            <button
              type="button"
              className={`v2-bench-pill${showOverlayGuides ? ' v2-bench-pill--active' : ''}`}
              onClick={() => setShowOverlayGuides((v) => !v)}
            >
              {showOverlayGuides ? '隐藏光学标线' : '显示光学标线'}
            </button>
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() => setPulseSeq((n) => n + 1)}
            >
              测试光学受击波
            </button>
          </div>
        </div>

        <div className="v2-bench-dock">
          <div className="v2-bench-group" role="group" aria-label="画质与降级切换">
            {qualityOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`v2-bench-pill${quality.preference === opt.id ? ' v2-bench-pill--active' : ''}`}
                onClick={() => setV2QualityPreference(opt.id)}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className={`v2-bench-pill${quality.reducedMotionActive ? ' v2-bench-pill--active' : ''}`}
              onClick={() =>
                setV2ReducedMotionPref(quality.reducedMotionActive ? 'off' : 'on')
              }
            >
              减少动效: {quality.reducedMotionActive ? '开' : '关'}
            </button>
          </div>

          <div className="v2-bench-group" role="group" aria-label="系统守卫抽检">
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() =>
                setGuard({
                  kind: 'sync_conflict',
                  serverUpdatedAt: '刚刚',
                  onUseServer: () => setGuard({ kind: 'none' }),
                  onKeepLocal: () => setGuard({ kind: 'none' }),
                  onExportBackup: () => setGuard({ kind: 'none' }),
                })
              }
            >
              测冲突窗
            </button>
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() =>
                setGuard({
                  kind: 'reward_celebration',
                  title: '测试奖励（ESC 可关）',
                  items: [
                    { label: '超级精灵球', count: 5 },
                    { label: '珍珠', count: 2000 },
                  ],
                  onDismiss: () => setGuard({ kind: 'none' }),
                })
              }
            >
              测奖励/ESC
            </button>
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() => setOfflineMsg((m) => (m ? null : '网络连接暂时中断，已切为本地暂存模式'))}
            >
              测断网条
            </button>
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() => setDuelVisible((v) => !v)}
            >
              测约战条
            </button>
            <button
              type="button"
              className="v2-bench-pill"
              onClick={() => setLazyMsg((m) => (m ? null : '正在载入场景纹理…'))}
            >
              测加载态
            </button>
          </div>
        </div>

        <V2SystemGuards
          offlineMessage={offlineMsg}
          onRetryOnline={() => setOfflineMsg(null)}
          duelInvite={
            duelVisible
              ? {
                  fromNickname: '龙脉之骑士',
                  roomCode: 'A7K9M2',
                  onAccept: () => setDuelVisible(false),
                  onDismiss: () => setDuelVisible(false),
                }
              : null
          }
          lazyLoadingLabel={lazyMsg}
          guard={guard}
        />
      </div>
    </div>
  );
};
