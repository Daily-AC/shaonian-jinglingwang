import type { SaveSlot } from '../../data/types.ts';
import type { TourResult } from '../../engine/islandTour.ts';

export interface TourPanel {
  save: SaveSlot;
  now: number;
  busy: boolean;
  submit: (uid?: string, sequence?: string) => Promise<TourResult | null>;
  fight: (result: TourResult) => void;
}
