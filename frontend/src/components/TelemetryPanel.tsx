import { evaluateFreshness } from '@cockpit/protocol';
import { useFreshnessNow } from '../hooks/useFreshnessNow';
import { useTelemetryStore } from '../store/telemetry.store';
import { FreshnessBadge } from './FreshnessBadge';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '�?"';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '�?"';
    const k = key.toLowerCase();
    if (k.includes('percent') || k.endsWith('_pct') || k === 'battery') return `${Math.round(value)} %`;
    if (k.includes('lat') || k.includes('lon') || k.includes('longitude') || k.includes('latitude')) return value.toFixed(5);
    if (k.includes('distance') || k.includes('height') || k.includes('alt') || k.includes('elevation')) return `${value.toFixed(1)} m`;
    if (k.includes('speed')) return `${value.toFixed(1)} m/s`;
    if (k.includes('heading') || k.includes('yaw') || k.includes('pitch') || k.includes('roll') || k.includes('direction')) return `${value.toFixed(0)} deg`;
    if (k.includes('temp')) return `${value.toFixed(1)} C`;
    if (k.includes('volt')) return `${value.toFixed(2)} V`;
    if (k.includes('time') && value > 1_000_000_000) return new Date(value).toLocaleTimeString();
    if (Number.isInteger(value)) return String(value);
    return value.toFixed(2);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((v) => formatValue(key, v)).join(', ');
  if (isRecord(value)) {
    return Object.entries(value)
      .map(([k, v]) => `${k}: ${formatValue(k, v)}`)
      .join(' / ');
  }
  return String(value);
}

function flattenEntries(value: unknown, prefix = ''): Array<{ key: string; label: string; value: unknown }> {
  if (!isRecord(value)) return prefix ? [{ key: prefix, label: prefix, value }] : [];
  const out: Array<{ key: string; label: string; value: unknown }> = [];
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isRecord(v)) {
      out.push(...Object.entries(v).map(([childK, childV]) => ({
        key: `${key}.${childK}`,
        label: `${k} ${childK}`.replace(/_/g, ' '),
        value: childV,
      })));
    } else {
      out.push({ key, label: k.replace(/_/g, ' '), value: v });
    }
  }
  return out;
}

export function TelemetryPanel({ deviceId: propDeviceId }: { deviceId?: string } = {}) {
  const now = useFreshnessNow();
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const devices = useTelemetryStore((s) => s.devices);
  const device = devices.find((d) => d.id === (propDeviceId ?? selected));
  const deviceId = propDeviceId ?? (device?.type === 'drone' ? device.id : device?.droneId ?? selected ?? '');
  const data = useTelemetryStore((s) => (deviceId ? s.data[deviceId] : undefined));
  const last = useTelemetryStore((s) => (deviceId ? s.lastUpdate[deviceId] : undefined));
  const socketStatus = useTelemetryStore((s) => s.socketStatus);
  const sim = useTelemetryStore((s) => s.simulatorConnected);
  const disconnected = socketStatus !== 'connected' || sim === false;

  const telemetryPayload = data
    ? Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'video' && k !== 'alerts' && k !== 'heartbeat'))
    : undefined;
  const hasTelemetry = !!telemetryPayload && Object.keys(telemetryPayload).length > 0;
  const rows = hasTelemetry ? flattenEntries(telemetryPayload) : [];

  const pos = data?.global_position?.position;
  const positionSummary = pos
    ? `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)} · ${pos.height.toFixed(1)} m`
    : 'No position';

  const state = (data?.flight_status?.flight_status as string | undefined) ?? 'unknown';

  return (
    <section className="panel drone-panel-section" aria-labelledby={`drone-panel-${deviceId}`}>
      <div className="panel-title-row">
        <h2 id={`drone-panel-${deviceId}`} className="panel-title-text">Drone Telemetry</h2>
        <span className={`pill pill-${state}`}>{state}</span>
      </div>

      <div className="freshness-row">
        <span className="freshness-row-label">Position</span>
        <FreshnessBadge deviceId={deviceId} item="position" source="telemetry" lastUpdateAt={last?.position} sourceAvailable={!!pos || last?.position !== undefined} disconnected={disconnected} now={now} />
      </div>
      <div className="position-summary" data-testid={`drone-position-${deviceId}`}>{positionSummary}</div>

      <div className="freshness-row">
        <span className="freshness-row-label">Telemetry</span>
        <FreshnessBadge deviceId={deviceId} item="telemetry" source="telemetry" lastUpdateAt={last?.telemetry} sourceAvailable={hasTelemetry || last?.telemetry !== undefined} disconnected={disconnected} now={now} />
      </div>

      {rows.length === 0 ? (
        <p className="muted">No telemetry yet.</p>
      ) : (
        <dl className="telemetry telemetry-generic">
          {rows.map((row) => (
            <div key={row.key} className="telemetry-row">
              <dt>{row.label}</dt>
              <dd title={row.key}>{formatValue(row.key, row.value)}</dd>
            </div>
          ))}
        </dl>
      )}

      <p className="muted freshness-note">State shown: {evaluateFreshness({ lastUpdateAt: last?.telemetry, now, sourceAvailable: hasTelemetry || last?.telemetry !== undefined, disconnected, source: 'telemetry' })} data is kept with age.</p>
    </section>
  );
}
