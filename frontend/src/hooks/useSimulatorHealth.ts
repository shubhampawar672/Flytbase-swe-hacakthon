import { useEffect } from 'react';
import { apiFetch } from '../api/client';
import { useTelemetryStore } from '../store/telemetry.store';

const POLL_MS = 2000;

export function useSimulatorHealth(): void {
  const setSimulatorConnected = useTelemetryStore((s) => s.setSimulatorConnected);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await apiFetch<{ simulator?: { connected?: boolean } }>('/api/health');
        if (!cancelled) setSimulatorConnected(res.simulator?.connected === true);
      } catch {
        if (!cancelled) setSimulatorConnected(false);
      }
    };
    void load();
    const id = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [setSimulatorConnected]);
}
