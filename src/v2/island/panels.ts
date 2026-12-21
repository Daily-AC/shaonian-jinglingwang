import type { SaveSlot } from '../../data/types.ts';
import type { TourResult } from '../../engine/islandTour.ts';

export interface TourPanel {
  save: SaveSlot;
  now: number;
  busy: boolean;
  submit: (
    uid?: string,
    sequence?: string,
    opts?: { useVoucher?: boolean },
  ) => Promise<TourResult | null>;
  fight: (result: TourResult) => void;
  voucherBalance?: number | null;
  voucherEnabled?: boolean;
  onRunActiveChange?: (active: boolean) => void;
}
