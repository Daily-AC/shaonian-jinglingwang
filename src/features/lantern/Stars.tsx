import React from 'react';
import { Star } from 'lucide-react';

export function Stars({ count }: { count: number }) {
  return (
    <span className="lf-stars" aria-label={count + ' 颗星'}>
      {[0, 1, 2].map((n) => (
        <Star key={n} className={n < count ? 'lf-earned' : ''} strokeWidth={2.3} />
      ))}
    </span>
  );
}
