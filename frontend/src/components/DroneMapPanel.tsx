import { Suspense, lazy, useEffect } from 'react';
import { DEVICES_TOPIC } from '@cockpit/protocol';
import type { DeviceInfo } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { useDeviceSubscriptions } from '../hooks/useDeviceSubscriptions';
import { useSimulatorHealth } from '../hooks/useSimulatorHealth';
import { useSocketStatusSync } from '../hooks/useSocketStatusSync';
import { socketClient } from '../socket/socket-client';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';

const CesiumMap = lazy(() => import('./CesiumMap').then((m) => ({ default: m.CesiumMap })));

export function DroneMapPanel() {
  const devices = useTelemetryStore((s) => s.devices);
  const setDevices = useTelemetryStore((s) => s.setDevices);

  useEffect(() => {
    socketClient.connect(config.apiUrl, config.orgId);
    const unsubscribe = socketClient.subscribe(DEVICES_TOPIC, (payload) => {
      if (Array.isArray(payload)) setDevices(payload as DeviceInfo[]);
    });
    apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
      .then((res) => {
        if (useTelemetryStore.getState().devices.length === 0) setDevices(res.devices);
      })
      .catch(() => undefined);
    return () => {
      unsubscribe();
    };
  }, [setDevices]);

  useDeviceSubscriptions(devices, config.orgId);
  useSocketStatusSync();
  useSimulatorHealth();

  return (
    <section className="incident-card" aria-labelledby="drone-map-heading">
      <div className="incident-card-head">
        <h2 id="drone-map-heading">Drone map</h2>
        <span className="muted">select a drone to focus</span>
      </div>
      <div className="incident-drone-map" data-testid={TESTIDS.droneMap}>
        <Suspense fallback={<div className="map-loading">Loading map…</div>}>
          <CesiumMap />
        </Suspense>
      </div>
    </section>
  );
}
