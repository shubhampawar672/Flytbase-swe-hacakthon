import { evaluateFreshness, formatFreshnessAge, freshnessAgeMs, type FreshnessSource } from '@cockpit/protocol';
import { freshnessItemTestId } from '../testids';

interface FreshnessBadgeProps {
  deviceId: string;
  item: 'position' | 'telemetry' | 'video';
  source: FreshnessSource;
  lastUpdateAt?: number | null;
  sourceAvailable: boolean;
  disconnected: boolean;
  now: number;
}

export function FreshnessBadge(props: FreshnessBadgeProps) {
  const state = evaluateFreshness({
    lastUpdateAt: props.lastUpdateAt,
    now: props.now,
    sourceAvailable: props.sourceAvailable,
    disconnected: props.disconnected,
    source: props.source,
  });
  const ageMs = freshnessAgeMs(props.lastUpdateAt, props.now);
  const label = state === 'unavailable' ? 'unavailable' : state === 'disconnected' ? 'disconnected' : state;
  return (
    <span className="freshness-wrap">
      <span
        className={`freshness-badge freshness-${state}`}
        data-testid={freshnessItemTestId(props.deviceId, props.item)}
        data-freshness={state}
        data-age-ms={ageMs ?? ''}
        aria-label={`${props.item} ${label}`}
        title={label}
      >
        {label}
      </span>
      <span className="freshness-age" data-testid={`${freshnessItemTestId(props.deviceId, props.item)}-age`}>
        {formatFreshnessAge(ageMs)}
      </span>
    </span>
  );
}
