import { useEffect, useState } from 'react';
import { FRESHNESS } from '@cockpit/protocol';

export function useFreshnessNow(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), FRESHNESS.evalIntervalMs);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}
