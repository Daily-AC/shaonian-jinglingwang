import React from 'react';
import { ChevronLeft, ChevronRight, ZoomIn } from 'lucide-react';
import { FlashModal } from './FlashChrome.tsx';
import { audio } from '../engine/audio.ts';
import '../styles/collection.css';

export const PortraitButton: React.FC<{ name: string; onOpen: () => void }> = ({ name, onOpen }) => (
  <button
    type="button"
    className="collection-zoom"
    aria-label={`放大查看${name}`}
    onClick={() => {
      audio.playSfx('click');
      onOpen();
    }}
  >
    <span><ZoomIn aria-hidden size={17} strokeWidth={2.5} />放大</span>
  </button>
);

interface PortraitProps {
  name: string;
  caption: string;
  onClose: () => void;
  controls?: React.ReactNode;
  onPrevious?: () => void;
  onNext?: () => void;
  children: React.ReactNode;
}

/** Replace the current panel, keeping its filters or selected party member intact. */
export const CollectionPortrait: React.FC<PortraitProps> = ({
  name, caption, onClose, controls, onPrevious, onNext, children,
}) => (
  <FlashModal
    title={name}
    variant="blue_steel"
    width={756}
    height={522}
    bodyClassName="collection-portrait"
    onClose={onClose}
    headerLeft={
      <button type="button" className="flash-btn-blue" onClick={onClose} data-autofocus="true">返回</button>
    }
    headerRight={controls}
  >
    {onPrevious && (
      <button type="button" className="collection-turn" aria-label="上一只" onClick={onPrevious}>
        <ChevronLeft size={30} aria-hidden />
      </button>
    )}
    <div className="collection-portrait-art">{children}</div>
    {onNext && (
      <button type="button" className="collection-turn" aria-label="下一只" onClick={onNext}>
        <ChevronRight size={30} aria-hidden />
      </button>
    )}
    <span className="collection-caption">{caption}</span>
  </FlashModal>
);
