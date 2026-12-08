import { useEffect } from 'react';
import { socketClient } from '../socket/socket-client';
import { useTelemetryStore } from '../store/telemetry.store';

export function useSocketStatusSync(): void {
  const setSocketStatus = useTelemetryStore((s) => s.setSocketStatus);
  useEffect(() => {
    setSocketStatus(socketClient.status);
    return socketClient.onStatus(setSocketStatus);
  }, [setSocketStatus]);
}
