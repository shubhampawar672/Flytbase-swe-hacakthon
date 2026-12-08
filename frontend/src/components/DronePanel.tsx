import { evaluateFreshness } from '@cockpit/protocol';
import { useFreshnessNow } from '../hooks/useFreshnessNow';
import { useTelemetryStore } from '../store/telemetry.store';
import { droneTestId, TESTIDS } from '../testids';
import { FreshnessBadge } from './FreshnessBadge';
import { TelemetryPanel } from './TelemetryPanel';
import { VideoTile } from './VideoTile';

const POS_ATTRS = ['global_position', 'attitude', 'flight_status'] as const;

export function DronePanel() {
  const now = useFreshnessNow();
  const devices = useTelemetryStore((s) => s.devices);
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const select = useTelemetryStore((s) => s.select);
  const panTo = useTelemetryStore((s) => s.panTo);
  const data = useTelemetryStore((s) => s.data);
  const lastUpdate = useTelemetryStore((s) => s.lastUpdate);
  const socketStatus = useTelemetryStore((s) => s.socketStatus);
  const sim = useTelemetryStore((s) => s.simulatorConnected);
  const drones = devices.filter((d) => d.type === 'drone');
  const selectedDrone = drones.find((d) => d.id === selected) ?? drones[0] ?? null;

  const disconnected = socketStatus !== 'connected' || sim === false;

  return (
    <section className="incident-card drone-panel" aria-labelledby="drones-heading" data-testid={TESTIDS.dronePanel}>
      <div className="incident-card-head">
        <h2 id="drones-heading">Drones</h2>
        <span className="muted">{drones.length}</span>
      </div>

      {drones.length === 0 ? (
        <p className="muted">No drones connected.</p>
      ) : (
        <div className="drone-panel-layout">
          <ul className="device-list drone-list" data-testid={TESTIDS.droneList}>
            {drones.map((drone) => {
              const d = data[drone.id];
              const last = lastUpdate[drone.id];
              const hasPos = !!d?.global_position;
              const hasTelem = POS_ATTRS.some((a) => d?.[a] !== undefined) || d?.battery !== undefined;
              const video = d?.video;
              const videoAvailable = video?.enabled === true && !!video.url;
              const posState = evaluateFreshness({ lastUpdateAt: last?.position, now, sourceAvailable: hasPos || last?.position !== undefined, disconnected, source: 'telemetry' });
              const telemState = evaluateFreshness({ lastUpdateAt: last?.telemetry, now, sourceAvailable: hasTelem || last?.telemetry !== undefined, disconnected, source: 'telemetry' });
              const videoState = evaluateFreshness({ lastUpdateAt: last?.video, now, sourceAvailable: videoAvailable, disconnected: disconnected || (videoAvailable && !last?.video), source: 'video' });
              const warning = [posState, telemState, videoState].some((s) => s === 'stale' || s === 'disconnected' || s === 'unavailable' || s === 'delayed');
              const isSelected = selectedDrone?.id === drone.id;
              return (
                <li key={drone.id}>
                  <button
                    type="button"
                    data-testid={droneTestId(drone.id)}
                    className={`device-row drone-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      select(drone.id);
                      panTo(drone.id);
                    }}
                    aria-pressed={isSelected}
                  >
                    <div className="device-main">
                      <span className="device-name">{drone.name}</span>
                      <span className="device-sub">{drone.id}</span>
                    </div>
                    <div className="device-pills drone-row-meta">
                      <span className={`pill pill-${d?.flight_status?.flight_status ?? 'unknown'}`}>{d?.flight_status?.flight_status ?? 'unknown'}</span>
                      {warning ? <span className="pill pill-warning">attention</span> : <span className="pill pill-ok">ok</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {selectedDrone ? (
            <div className="drone-detail" data-testid={TESTIDS.droneDetail} data-selected-drone={selectedDrone.id}>
              <div className="drone-detail-head">
                <div>
                  <div className="drone-detail-name">{selectedDrone.name}</div>
                  <div className="muted drone-detail-id">{selectedDrone.id}</div>
                </div>
                <div className="drone-detail-badges">
                  <FreshnessBadge deviceId={selectedDrone.id} item="position" source="telemetry" lastUpdateAt={lastUpdate[selectedDrone.id]?.position} sourceAvailable={!!data[selectedDrone.id]?.global_position || lastUpdate[selectedDrone.id]?.position !== undefined} disconnected={disconnected} now={now} />
                  <FreshnessBadge deviceId={selectedDrone.id} item="telemetry" source="telemetry" lastUpdateAt={lastUpdate[selectedDrone.id]?.telemetry} sourceAvailable={!!data[selectedDrone.id]?.battery || !!data[selectedDrone.id]?.flight_status || !!data[selectedDrone.id]?.attitude || lastUpdate[selectedDrone.id]?.telemetry !== undefined} disconnected={disconnected} now={now} />
                  <FreshnessBadge deviceId={selectedDrone.id} item="video" source="video" lastUpdateAt={lastUpdate[selectedDrone.id]?.video} sourceAvailable={data[selectedDrone.id]?.video?.enabled === true && !!data[selectedDrone.id]?.video?.url} disconnected={disconnected || (data[selectedDrone.id]?.video?.enabled === true && !!data[selectedDrone.id]?.video?.url && !lastUpdate[selectedDrone.id]?.video)} now={now} />
                </div>
              </div>

              <TelemetryPanel deviceId={selectedDrone.id} />
              <VideoTile deviceId={selectedDrone.id} deviceName={selectedDrone.name} />

              <div className="drone-warnings" aria-label="Warnings">
                {!data[selectedDrone.id]?.flight_status && <span className="pill pill-warning">no telemetry yet</span>}
                {disconnected && <span className="pill pill-warning">link issue</span>}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
