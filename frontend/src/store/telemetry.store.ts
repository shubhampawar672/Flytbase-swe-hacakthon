import { create } from 'zustand';
import type {
  AlertPayload,
  AttitudePayload,
  BatteryPayload,
  DeviceInfo,
  DockPayload,
  FlightStatusPayload,
  GlobalPositionPayload,
  HeartbeatPayload,
  TelemetryAttribute,
  VideoPayload,
} from '@cockpit/protocol';
import { isBugOn } from '../bugs';

export interface DeviceData {
  heartbeat?: HeartbeatPayload;
  global_position?: GlobalPositionPayload;
  attitude?: AttitudePayload;
  battery?: BatteryPayload;
  flight_status?: FlightStatusPayload;
  video?: VideoPayload;
  dock?: DockPayload;
}

export interface RigAlert extends AlertPayload {
  id: string;
  deviceId: string;
}

export type TrackPoint = [lon: number, lat: number, asl: number];

export type FreshnessItem = 'position' | 'telemetry' | 'video';

export interface DeviceFreshness {
  position?: number;
  telemetry?: number;
  video?: number;
}

const MAX_ALERTS = 20;
const MAX_TRACK = 2000;
const TELEMETRY_ATTRIBUTES = new Set<TelemetryAttribute>(['battery', 'attitude', 'flight_status']);

let alertSeq = 0;

export interface TelemetryState {
  devices: DeviceInfo[];
  selectedDeviceId: string | null;
  data: Record<string, DeviceData>;
  track: Record<string, TrackPoint[]>;
  alerts: RigAlert[];
  lastUpdate: Record<string, DeviceFreshness>;
  socketStatus: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  simulatorConnected: boolean | null;
  /** Bumped by panTo(); the map flies to the device when it sees a new seq. */
  panRequest: { deviceId: string; seq: number } | null;
  setDevices: (devices: DeviceInfo[]) => void;
  select: (deviceId: string) => void;
  panTo: (deviceId: string) => void;
  applyPayload: (deviceId: string, attribute: TelemetryAttribute, payload: unknown) => void;
  markVideoEvidence: (deviceId: string, at?: number) => void;
  setSocketStatus: (status: TelemetryState['socketStatus']) => void;
  setSimulatorConnected: (connected: boolean | null) => void;
  pushAlert: (deviceId: string, alert: AlertPayload) => void;
  dismissAlert: (id: string) => void;
  reset: () => void;
}

export const useTelemetryStore = create<TelemetryState>((set, get) => ({
  devices: [],
  selectedDeviceId: null,
  panRequest: null,
  data: {},
  track: {},
  alerts: [],
  lastUpdate: {},
  socketStatus: 'disconnected',
  simulatorConnected: null,

  setDevices(devices) {
    const { selectedDeviceId: current, data, track, lastUpdate } = get();
    const ids = new Set(devices.map((d) => d.id));
    const stillThere = current !== null && ids.has(current);
    const firstDrone = devices.find((d) => d.type === 'drone')?.id ?? devices[0]?.id ?? null;
    const prune = <T,>(rec: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(rec).filter(([id]) => ids.has(id)));
    set({ devices, selectedDeviceId: stillThere ? current : firstDrone, data: prune(data), track: prune(track), lastUpdate: prune(lastUpdate) });
  },

  select(deviceId) {
    set({ selectedDeviceId: deviceId });
  },

  panTo(deviceId) {
    set({ panRequest: { deviceId, seq: (get().panRequest?.seq ?? 0) + 1 } });
  },

  applyPayload(deviceId, attribute, payload) {
    if (attribute === 'alerts') {
      get().pushAlert(deviceId, payload as AlertPayload);
      if (isBugOn('stale_as_live')) {
        const now = Date.now();
        set((s) => {
          const nextLast: Record<string, DeviceFreshness> = { ...s.lastUpdate };
          const ids = new Set([deviceId, ...s.devices.map((d) => d.id), ...Object.keys(s.data), ...Object.keys(nextLast)]);
          for (const id of ids) {
            const prevFresh = nextLast[id] ?? {};
            nextLast[id] = { ...prevFresh, position: now, telemetry: now, video: now };
          }
          return { lastUpdate: nextLast };
        });
      }
      return;
    }
    set((s) => {
      const next: DeviceData = { ...(s.data[deviceId] ?? {}), [attribute]: payload };
      const patch: Partial<TelemetryState> = { data: { ...s.data, [deviceId]: next } };
      const now = Date.now();
      if (isBugOn('stale_as_live')) {
        const nextLast: Record<string, DeviceFreshness> = { ...s.lastUpdate };
        const ids = new Set([deviceId, ...s.devices.map((d) => d.id), ...Object.keys(s.data), ...Object.keys(nextLast)]);
        for (const id of ids) {
          const prevFresh = nextLast[id] ?? {};
          nextLast[id] = { ...prevFresh, position: now, telemetry: now, video: now };
        }
        patch.lastUpdate = nextLast;
      } else {
        const prevFresh = s.lastUpdate[deviceId] ?? {};
        let fresh: DeviceFreshness | null = null;
        if (attribute === 'global_position') {
          const p = (payload as GlobalPositionPayload).position;
          const prev = s.track[deviceId] ?? [];
          const appended = [...prev, [p.longitude, p.latitude, p.elevation] as TrackPoint];
          patch.track = { ...s.track, [deviceId]: appended.length > MAX_TRACK ? appended.slice(-MAX_TRACK) : appended };
          fresh = { ...prevFresh, position: now };
        } else if (TELEMETRY_ATTRIBUTES.has(attribute)) {
          fresh = { ...prevFresh, telemetry: now };
        }
        if (fresh) patch.lastUpdate = { ...s.lastUpdate, [deviceId]: fresh };
      }
      return patch;
    });
  },

  markVideoEvidence(deviceId, at = Date.now()) {
    set((s) => {
      const prev = s.lastUpdate[deviceId] ?? {};
      if (prev.video === at) return s;
      return { lastUpdate: { ...s.lastUpdate, [deviceId]: { ...prev, video: at } } };
    });
  },

  setSocketStatus(socketStatus) {
    set((s) => (s.socketStatus === socketStatus ? s : { socketStatus }));
  },

  setSimulatorConnected(simulatorConnected) {
    set((s) => (s.simulatorConnected === simulatorConnected ? s : { simulatorConnected }));
  },

  pushAlert(deviceId, alert) {
    set((s) => {
      const entry: RigAlert = { ...alert, deviceId, id: `a-${++alertSeq}` };
      const alerts = [...s.alerts, entry];
      return { alerts: alerts.length > MAX_ALERTS ? alerts.slice(-MAX_ALERTS) : alerts };
    });
  },

  dismissAlert(id) {
    set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) }));
  },

  reset() {
    set({ devices: [], selectedDeviceId: null, data: {}, track: {}, alerts: [], panRequest: null, lastUpdate: {}, socketStatus: 'disconnected', simulatorConnected: null });
  },
}));
