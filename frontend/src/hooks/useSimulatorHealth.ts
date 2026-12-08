import { useEffect } from 'react';
import { apiFetch } from '../api/client';
import { useTelemetryStore } from '../store/telemetry.store';

const POLL_MS = 2000;

interface HealthResponse {
  status?: string;
  simulator?: 'connected' | 'disconnected' | string;
  video?: string;
  uptime?: number;
}

export function useSimulatorHealth(): void {
  const setSimulatorConnected = useTelemetryStore((s) => s.setSimulatorConnected);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await apiFetch<HealthResponse>('/api/health');
        if (cancelled) return;
        // The API reports `simulator` as a string. Only an explicit
        // "disconnected" counts as down; unknown/not-yet-polled stays unknown.
        if (res.simulator === 'connected') setSimulatorConnected(true);
        else if (res.simulator === 'disconnected') setSimulatorConnected(false);
        else setSimulatorConnected(null);
      } catch {
        // A failed poll means health is unknown, not that the simulator is down.
        if (!cancelled) setSimulatorConnected(null);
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
