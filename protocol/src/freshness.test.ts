import { describe, expect, it } from 'vitest';
import { evaluateFreshness, FRESHNESS } from './freshness';

describe('freshness', () => {
  it('returns unavailable when source missing', () => {
    expect(evaluateFreshness({ now: 1000, sourceAvailable: false, disconnected: false, source: 'telemetry' })).toBe('unavailable');
  });
  it('returns disconnected when explicitly disconnected', () => {
    expect(evaluateFreshness({ now: 1000, lastUpdateAt: 900, sourceAvailable: true, disconnected: true, source: 'telemetry' })).toBe('disconnected');
  });
  it('transitions live->delayed->stale', () => {
    const base = { sourceAvailable: true, disconnected: false, source: 'telemetry' as const, lastUpdateAt: 0 };
    expect(evaluateFreshness({ ...base, now: FRESHNESS.telemetry.liveMs })).toBe('live');
    expect(evaluateFreshness({ ...base, now: FRESHNESS.telemetry.liveMs + 1 })).toBe('delayed');
    expect(evaluateFreshness({ ...base, now: FRESHNESS.telemetry.delayedMs + 1 })).toBe('stale');
    expect(evaluateFreshness({ ...base, now: FRESHNESS.telemetry.staleMs + 1 })).toBe('stale');
  });
});
