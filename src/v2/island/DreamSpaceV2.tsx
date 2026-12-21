import React, { useEffect, useRef, useState } from 'react';
import { DREAM_MS, dreamAt, dreamCap, dreamRemaining, progressAt, type TourResult } from '../../engine/islandTour.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import type { TourPanel } from './panels.ts';

export function DreamSpaceV2({
  save,
  now,
  busy,
  submit,
  startDream,
  voucherBalance = null,
  voucherEnabled = false,
  onRunActiveChange,
}: TourPanel & {
  startDream: (o: { speciesId: string; level: number; weakenRatio: number }) => void;
}) {
  const [run, setRun] = useState<TourResult | null>(null);
  const [hp, setHp] = useState(120);
  const [left, setLeft] = useState(39);
  const start = useRef(0);
  const last = useRef(-Infinity);
  const done = useRef(false);
  const species = dreamAt(now).species;
  const prog = progressAt(save, now);
  const remaining = dreamRemaining(prog);
  const cap = dreamCap(prog);
  const canUseVoucher = voucherEnabled && typeof voucherBalance === 'number' && voucherBalance >= 1;
  const hit = () => {
    const t = performance.now();
    if (done.current || !run || t - start.current >= DREAM_MS || t - last.current < 120) return;
    last.current = t;
    const beat = (t - start.current) % 800;
    setHp((n) => Math.max(0, n - (beat > 280 && beat < 520 ? 6 : 2)));
  };
  useEffect(() => {
    if (!run) return;
    onRunActiveChange?.(true);
    return () => onRunActiveChange?.(false);
  }, [run, onRunActiveChange]);
  useEffect(() => {
    if (!run) return;
    const timer = window.setInterval(
      () => setLeft(Math.max(0, Math.ceil((DREAM_MS - performance.now() + start.current) / 1000))),
      80,
    );
    const press = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      e.preventDefault();
      if (!e.repeat) hit();
    };
    window.addEventListener('keydown', press, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', press, true);
    };
  }, [run]);
  useEffect(() => {
    if (!run?.species || done.current || (hp && left)) return;
    done.current = true;
    startDream({ speciesId: run.species, level: run.level!, weakenRatio: Math.max(.08, hp / 120) });
  }, [run, hp, left, startDream]);
  return (
    <div className='tour-dream' style={{ backgroundImage: 'url(' + assetUrl('./assets/maps/bg_constellation_sky.jpg') + ')' }}>
      <div className='tour-clock'>00:{String(left).padStart(2, '0')}</div>
      <div className='tour-moon'>
        <img alt={getSpecies(species).name} src={assetUrl(getSpriteAssetPath(species))} />
      </div>
      <div className='tour-meter' role='progressbar' aria-label='幻梦体力' aria-valuenow={hp} aria-valuemax={120}>
        <i style={{ width: hp / 1.2 + '%' }} />
        <b>体力{hp} / 120</b>
      </div>
      {run
        ? (
          <>
            <div className='tour-beat'>
              <i />
            </div>
            <button type='button' className='tour-strike' onClick={hit}>命中金区加倍 · 点按或按空格</button>
          </>
        )
        : remaining > 0
          ? (
            <>
              <p>
                {getSpecies(species).name} · 击破护盾后更容易收服，今日还可进入 {remaining}/{cap} 次
              </p>
              <ActionPlateButton
                tone='gold'
                label={busy ? '正在进入' : '开始对抗'}
                disabled={busy}
                dataAttrs={{ 'data-v2-dream-start': 'true' }}
                onClick={async () => {
                  const r = await submit();
                  if (r?.dream) {
                    start.current = performance.now();
                    setRun(r);
                  }
                }}
              />
            </>
          )
          : (
            <>
              <p>
                {getSpecies(species).name} · 今日 {prog.dream}/{cap} 次已完成，可使用活动重置券加次继续挑战
              </p>
              <ActionPlateButton
                tone='gold'
                label={busy ? '正在加次进入' : '消耗 1 张重置券开始对抗'}
                disabled={busy || !canUseVoucher}
                dataAttrs={{ 'data-v2-dream-voucher': 'true' }}
                onClick={async () => {
                  const r = await submit(undefined, undefined, { useVoucher: true });
                  if (r?.dream) {
                    start.current = performance.now();
                    setRun(r);
                  }
                }}
              />
              <small className='tour-dream-voucher-hint'>
                {voucherEnabled
                  ? typeof voucherBalance === 'number' && voucherBalance >= 1
                    ? `当前持有活动重置券 ${voucherBalance} 张 · 每次消耗 1 张`
                    : '当前活动重置券 0 张 · 明日零点自动刷新 3 次免费额度'
                  : '联网登录后可使用活动重置券加次 · 明日零点刷新'}
              </small>
            </>
          )}
    </div>
  );
}
