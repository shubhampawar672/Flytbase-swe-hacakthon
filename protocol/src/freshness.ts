export const FRESHNESS = {
  telemetry: { liveMs: 3000, delayedMs: 10000, staleMs: 30000 },
  video: { liveMs: 5000, delayedMs: 15000, staleMs: 30000 },
  participant: { liveMs: 10000, delayedMs: 30000, staleMs: 120000 },
  evalIntervalMs: 1000,
} as const;

export type FreshnessState = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';

export type FreshnessSource = 'telemetry' | 'video' | 'participant';

export interface FreshnessInput {
  lastUpdateAt?: number | null;
  now: number;
  sourceAvailable: boolean;
  disconnected: boolean;
  source: FreshnessSource;
}

export function evaluateFreshness(input: FreshnessInput): FreshnessState {
  if (!input.sourceAvailable) return 'unavailable';
  const last = input.lastUpdateAt;
  const hasLast = last !== undefined && last !== null && Number.isFinite(last);
  if (input.disconnected) return 'disconnected';
  if (!hasLast) return 'unavailable';
  const ageMs = Math.max(0, input.now - (last as number));
  const t = FRESHNESS[input.source];
  if (ageMs <= t.liveMs) return 'live';
  if (ageMs <= t.delayedMs) return 'delayed';
  if (ageMs <= t.staleMs) return 'stale';
  return 'stale';
}

export function freshnessAgeMs(lastUpdateAt: number | null | undefined, now: number): number | null {
  if (lastUpdateAt === undefined || lastUpdateAt === null || !Number.isFinite(lastUpdateAt)) return null;
  return Math.max(0, now - lastUpdateAt);
}

export function formatFreshnessAge(ageMs: number | null): string {
  if (ageMs === null) return 'no update';
  const sec = Math.max(0, Math.floor(ageMs / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s ago`;
}
