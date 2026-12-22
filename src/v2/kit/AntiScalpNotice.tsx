import React from 'react';
import { createPortal } from 'react-dom';
import { ShieldAlert } from 'lucide-react';
import {
  ANTI_SCALP_MODAL_COPY,
  FREE_PLAY_BADGE_PREFIX,
  FREE_PLAY_BADGE_SUFFIX,
  FREE_PLAY_SITE_HOST,
} from '../../engine/antiScalpNotice.ts';
import { V2GameButton, V2ModalFrame } from './V2SurfaceKit.tsx';
import './AntiScalpNotice.css';

export type FreePlayBadgePlacement = 'hall-top' | 'hall-bottom' | 'starter' | 'trainer-card';

export interface FreePlayCornerBadgeProps {
  placement: FreePlayBadgePlacement;
  testId?: string;
}

export const FreePlayCornerBadge: React.FC<FreePlayCornerBadgeProps> = ({ placement, testId }) => (
  <div
    className={`anti-scalp-badge anti-scalp-badge--${placement}`}
    role="note"
    aria-label="免费公益防骗提示"
    data-testid={testId ?? `free-play-badge-${placement}`}
  >
    <span>{FREE_PLAY_BADGE_PREFIX}</span>
    <strong className="anti-scalp-host">{FREE_PLAY_SITE_HOST}</strong>
    <span>{FREE_PLAY_BADGE_SUFFIX}</span>
  </div>
);

export interface NewAccountAntiScalpModalProps {
  viewport?: HTMLElement | null;
  onDismiss: () => void;
}

export const NewAccountAntiScalpModal: React.FC<NewAccountAntiScalpModalProps> = ({
  viewport = null,
  onDismiss,
}) => {
  const modal = (
    <V2ModalFrame
      modalId="anti_scalp_notice"
      heading={ANTI_SCALP_MODAL_COPY.title}
      width={viewport ? 440 : 672}
      height={viewport ? 376 : 376}
      onClose={onDismiss}
      closeAttrs={{ 'data-testid': 'anti-scalp-close-btn' }}
    >
      <div
        className="anti-scalp-modal"
        data-reader={Boolean(viewport)}
        data-testid="anti-scalp-modal"
      >
        <div className="anti-scalp-modal-card">
          <div className="anti-scalp-modal-head">
            <span className="anti-scalp-modal-icon" aria-hidden="true">
              <ShieldAlert size={20} strokeWidth={2.4} />
            </span>
            <p className="anti-scalp-modal-lead">
              《少年精灵王》是粉丝免费公益项目，唯一官网为
              <span className="anti-scalp-modal-domain">{FREE_PLAY_SITE_HOST}</span>
            </p>
          </div>

          <p className="anti-scalp-modal-copy">{ANTI_SCALP_MODAL_COPY.detail}</p>
          <p className="anti-scalp-modal-alert">{ANTI_SCALP_MODAL_COPY.refundTip}</p>
        </div>

        <div className="anti-scalp-modal-actions">
          <V2GameButton
            tone="gold"
            className="anti-scalp-modal-btn"
            data-v2-autofocus="true"
            data-testid="anti-scalp-confirm-btn"
            onClick={onDismiss}
          >
            {ANTI_SCALP_MODAL_COPY.confirmLabel}
          </V2GameButton>
        </div>
      </div>
    </V2ModalFrame>
  );

  return viewport ? createPortal(modal, viewport) : modal;
};
