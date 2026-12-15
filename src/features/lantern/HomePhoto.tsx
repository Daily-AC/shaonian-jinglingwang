import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import type { FestivalPhoto } from '../../../shared/festival.ts';
import { setFestivalPhoto, type AuthoritativeActionBridge } from '../../engine/api.ts';
import { useV2ActionLock, useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import { paintPhoto } from './Postcard.tsx';
import './festival.css';

export function HomePhoto({
  viewport,
  photo,
  expanded,
  conflict,
  onOpen,
  onClose,
  bridge,
}: {
  viewport?: HTMLElement | null;
  photo: FestivalPhoto;
  expanded: boolean;
  conflict: boolean;
  onOpen: () => void;
  onClose: () => void;
  bridge: AuthoritativeActionBridge;
}) {
  // Keep a small preview on the wall. Encode the full postcard only on demand.
  const width = expanded ? 1920 : 288;
  const identity = JSON.stringify(photo);
  const [image, setImage] = useState<{ identity: string; width: number; url: string } | null>(null);
  const url = image?.identity === identity && image.width === width ? image.url : '';
  const [failed, setFailed] = useState(false);
  const { busy: removing, runLocked } = useV2ActionLock();
  const [confirming, setConfirming] = useState(false);
  const [retry, setRetry] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useV2FocusTrap(box, expanded && !conflict);
  useV2EscapeHatch(
    'home-photo',
    expanded,
    () => {
      if (!removing) onClose();
    },
    90,
  );
  useEffect(() => {
    setConfirming(false);
  }, [expanded]);
  useEffect(() => {
    let current = true;
    const saved: FestivalPhoto = JSON.parse(identity);
    setFailed(false);
    setImage(null);
    void paintPhoto(saved.street, saved.pair, '双人守灯', width).then(
      (value) => {
        if (current) setImage({ identity, width, url: value });
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [identity, retry, width]);
  const remove = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    await runLocked(async () => {
      const response = await bridge.run((slot) => setFestivalPhoto(slot, { action: 'remove' }));
      if (response) onClose();
    });
  };
  if (!expanded)
    return (
      <button className="lf-frame" title="灯会合照" aria-label="查看小屋合照" onClick={onOpen}>
        {url ? <img src={url} alt="" draggable={false} /> : <span>灯会合照</span>}
      </button>
    );
  const panel = (
    <div ref={box} className="lf-world lf-framed" data-viewport={Boolean(viewport)} role="dialog" aria-modal="true" aria-label="小屋合照">
      <div className="lf-photo" data-conflict={conflict}>
        {url ? (
          <img src={url} alt="双人守灯纪念照" />
        ) : failed ? (
          <button className="lf-action" onClick={() => setRetry((n) => n + 1)}>
            重新加载合照
          </button>
        ) : (
          <p>正在打开相框…</p>
        )}
        <div className="lf-actions">
          <button className="lf-action lf-secondary" disabled={removing} onClick={onClose}>
            <X />
            返回
          </button>
          {url && (
            <a className="lf-action" download="小屋合照.png" href={url}>
              <Download />
              保存合照
            </a>
          )}
          <button className="lf-link" disabled={removing || conflict} onClick={remove}>
            {removing ? '取下中…' : confirming ? '确认取下这张合照' : '取下合照'}
          </button>
        </div>
      </div>
    </div>
  );
  return viewport ? createPortal(panel, viewport) : panel;
}
