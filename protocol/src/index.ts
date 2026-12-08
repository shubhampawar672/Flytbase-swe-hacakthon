export * from './freshness.js';

export const ORG_ID = 'flytbase';

export type FlightStatus = 'standby' | 'taking_off' | 'in_flight' | 'landing';

export type DroneAttribute =
  | 'heartbeat'
  | 'global_position'
  | 'attitude'
  | 'battery'
  | 'flight_status'
  | 'alerts'
  | 'video';

export type DockAttribute = 'heartbeat' | 'dock';

export type TelemetryAttribute = DroneAttribute | DockAttribute;

export const DRONE_ATTRIBUTES: DroneAttribute[] = [
  'heartbeat',
  'global_position',
  'attitude',
  'battery',
  'flight_status',
  'alerts',
  'video',
];

export const DOCK_ATTRIBUTES: DockAttribute[] = ['heartbeat', 'dock'];

export function topic(orgId: string, deviceId: string, attribute: TelemetryAttribute): string {
  return `${orgId}/${deviceId}/telemetry/${attribute}`;
}

export interface ParsedTopic {
  orgId: string;
  deviceId: string;
  attribute: TelemetryAttribute;
}

export function parseTopic(t: string): ParsedTopic | null {
  const parts = t.split('/');
  if (parts.length !== 4 || parts[2] !== 'telemetry') return null;
  return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] as TelemetryAttribute };
}

export interface HeartbeatPayload {
  connected: boolean;
  system_time: number;
  device_heartbeat_timestamp: number;
}

export interface GlobalPositionPayload {
  position: {
    latitude: number;
    longitude: number;
    height: number;
    elevation: number;
    gps_satellites: number;
  };
  speed: { horizontal: number; vertical: number };
  home_position: { latitude: number; longitude: number; distance: number };
  timestamp: number;
}

export interface AttitudePayload {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface BatteryPayload {
  percent: number;
  voltage: number;
  temperature: number;
  remaining_flight_time: number;
}

export interface FlightStatusPayload {
  flight_status: FlightStatus;
  mode: 'auto' | 'manual';
  in_air: boolean;
  armed: boolean;
}

export interface AlertPayload {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

export interface VideoPayload {
  enabled: boolean;
  url: string | null;
}

export type DockStatus = 'closed' | 'opening' | 'open' | 'closing';

export interface DockPayload {
  status: DockStatus;
  dock_location: { latitude: number; longitude: number; altitude: number };
  weather: {
    temperature: number;
    humidity: number;
    rainfall: number;
    wind: { speed: number; direction: number };
  };
}

export type CommandType = 'takeoff' | 'land';

export interface Command {
  deviceId: string;
  type: CommandType;
}

export interface CommandAck {
  ok: boolean;
  error?: string;
}

export interface SimControl {
  action: 'start' | 'stop' | 'reset';
  speed?: number;
}

export interface VideoControl {
  action: 'start' | 'stop';
  deviceId?: string;
}

export interface DeviceInfo {
  id: string;
  type: 'drone' | 'dock';
  name: string;
  dockId?: string;
  droneId?: string;
}

export interface DroneSnapshot {
  id: string;
  status: FlightStatus;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}

export interface SimSnapshot {
  running: boolean;
  speed: number;
  tick: number;
  drones: Record<string, DroneSnapshot>;
}

export const DEVICES_TOPIC = 'devices';

export interface AddDroneRequest {
  name?: string;
  latitude?: number;
  longitude?: number;
}

export interface PublishMessage {
  topic: string;
  payload: unknown;
}

export const CLIENT_EVENTS = {
  SUBSCRIBE: 'Subscribe',
  UNSUBSCRIBE: 'Unsubscribe',
  COMMAND: 'command',
} as const;

export const SIM_EVENTS = {
  PUBLISH: 'publish',
} as const;

export type FaultKind =
  | 'socket-kick'
  | 'socket-refuse'
  | 'socket-delay'
  | 'socket-drop'
  | 'sim-offline'
  | 'video-freeze'
  | 'video-stutter'
  | 'video-degrade'
  | 'video-flicker';

export const FAULT_KINDS: FaultKind[] = [
  'socket-kick',
  'socket-refuse',
  'socket-delay',
  'socket-drop',
  'sim-offline',
  'video-freeze',
  'video-stutter',
  'video-degrade',
  'video-flicker',
];

export interface FaultRequest {
  kind: FaultKind;
  /** Video faults only: one drone, or every drone when omitted. */
  deviceId?: string;
  /** How long the fault stays active. Omitted = until cleared (kick is instantaneous). */
  seconds?: number;
  /** socket-delay: milliseconds; socket-drop: percent 0..100; video-flicker: restart period in seconds. */
  value?: number;
}

export interface ActiveFault {
  kind: FaultKind;
  deviceId?: string;
  /** Epoch ms when it clears itself, or null when it stays until cleared. */
  until: number | null;
  value?: number;
}

export type IncidentStatus = 'active' | 'ended';

export type ParticipantRole = 'owner' | 'participant';

export type ParticipantStatus = 'joined' | 'connected' | 'disconnected' | 'left';

export type IncidentEventType =
  | 'incident_started'
  | 'incident_ended'
  | 'incident_location_updated'
  | 'participant_joined'
  | 'participant_left'
  | 'participant_connected'
  | 'participant_disconnected'
  | 'participant_location'
  | 'marker_upserted'
  | 'marker_deleted'
  | 'chat_message'
  | 'drone_snapshot'
  | 'drone_telemetry'
  | 'freshness_changed'
  | 'sim_event';

export const INCIDENT_CONFIG = {
  namespace: '/incidents',
  tokenBytes: 16,
  incidentNameMaxLength: 80,
  displayNameMaxLength: 60,
  sessionStoragePrefix: 'flytbase.incident.session.',
  displayNameStoragePrefix: 'flytbase.incident.name.',
  socketReconnectDelayMs: 1000,
  socketReconnectDelayMaxMs: 5000,
  socketServerKickRetryMs: 1000,
  socketRejectedRetryMs: 2000,
  elapsedTickMs: 1000,
  coordinateDecimals: 5,
  mapDefaultLongitude: 0,
  mapDefaultLatitude: 20,
  mapDefaultHeightM: 20000000,
  mapFlyHeightM: 1200,
  markerLabelMaxLength: 120,
  messageBodyMaxLength: 1000,
  photoUrlMaxLength: 500,
  clientIdMaxLength: 128,
  areaMinPoints: 3,
} as const;

export const INCIDENT_SOCKET_EVENTS = {
  STATE: 'incident.state',
  EVENT: 'incident.event',
  ERROR: 'incident.error',
  LEAVE: 'incident.leave',
} as const;

export interface IncidentInfo {
  id: string;
  name: string;
  status: IncidentStatus;
  createdAt: number;
  endedAt?: number;
}

export interface ParticipantView {
  id: string;
  incidentId: string;
  name: string;
  role: ParticipantRole;
  status: ParticipantStatus;
  joinedAt: number;
  lastSeenAt: number;
}

export interface IncidentLocation {
  lat: number;
  lng: number;
  updatedAt: number;
  updatedBy: string;
}

export interface MapPosition {
  lat: number;
  lng: number;
}

/** The place a shared item refers to, plus the drone it relates to if any. */
export interface IncidentContext {
  position: MapPosition | null;
  droneId: string | null;
}

export type MarkerKind = 'point' | 'area';

export type MarkerType = 'poi' | 'hazard' | 'staging' | 'person';

export const MARKER_TYPES: MarkerType[] = ['poi', 'hazard', 'staging', 'person'];

export type MarkerStatus = 'current' | 'superseded';

export interface IncidentMarker {
  id: string;
  incidentId: string;
  kind: MarkerKind;
  /** Point markers only; null for areas. */
  markerType: MarkerType | null;
  label: string;
  /** Point markers only. */
  position: MapPosition | null;
  /** Area markers only; at least `INCIDENT_CONFIG.areaMinPoints` vertices. */
  polygon: MapPosition[] | null;
  context: IncidentContext;
  status: MarkerStatus;
  version: number;
  supersedesId?: string;
  createdBy: string;
  createdByName: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  incidentId: string;
  fromParticipantId: string;
  fromName: string;
  /** null = everyone. */
  toParticipantId: string | null;
  toName?: string;
  body: string;
  photoUrl?: string;
  context: IncidentContext;
  sentAt: number;
  /** When at least one intended recipient was connected at send time; null = sent only. */
  deliveredAt: number | null;
}

export interface IncidentDroneState {
  deviceId: string;
  state: Record<string, unknown>;
  lastUpdateAt: number | null;
  freshness: import('./freshness.js').FreshnessState;
}

export interface IncidentSnapshot {
  incident: IncidentInfo;
  participants: ParticipantView[];
  location: IncidentLocation | null;
  /** Current, non-superseded markers/areas. */
  markers: IncidentMarker[];
  /** Recent chat messages visible to the viewer. */
  messages: ChatMessage[];
  /** Recent incident events visible to the viewer, oldest to newest. */
  recentEvents: IncidentEvent[];
  /** Latest known drone state with freshness. */
  drones: IncidentDroneState[];
  lastSeq: number;
  serverTime: number;
}

export type IncidentState = IncidentSnapshot;

export interface IncidentEventActor {
  sessionId: string | null;
  participantId: string | null;
}

export interface IncidentEvent {
  id: string;
  incidentId: string;
  seq: number;
  type: IncidentEventType;
  actor: IncidentEventActor;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface CreateIncidentRequest {
  name: string;
  ownerName: string;
  sessionId?: string;
}

export interface CreateIncidentResponse {
  incident: IncidentInfo;
  participant: ParticipantView;
  token: string;
  joinPath: string;
  state: IncidentState;
}

export interface JoinIncidentRequest {
  name: string;
  sessionId?: string;
}

export interface JoinIncidentResponse {
  incident: IncidentInfo;
  participant: ParticipantView;
  state: IncidentState;
}

export interface LeaveIncidentResponse {
  ok: true;
}

export interface EndIncidentResponse {
  incident: IncidentInfo;
}

export interface IncidentHistory {
  incident: IncidentInfo;
  participants: ParticipantView[];
  startTime: number;
  endTime: number | null;
  itemCount: number;
  snapshot: IncidentSnapshot;
}

export interface SetIncidentLocationRequest {
  sessionId: string;
  lat: number;
  lng: number;
}

export interface SetIncidentLocationResponse {
  location: IncidentLocation;
}

export interface CreateMarkerRequest {
  sessionId: string;
  /** Client-generated id; retries and double-clicks reuse it. */
  id: string;
  kind: MarkerKind;
  markerType?: MarkerType | null;
  label: string;
  position?: MapPosition | null;
  polygon?: MapPosition[] | null;
  context?: { droneId?: string | null } | null;
  /** For replacing an area: the id of the previous version. */
  supersedes?: string | null;
}

export interface CreateMarkerResponse {
  marker: IncidentMarker;
  supersedes: string[];
}

export interface CreateMessageRequest {
  sessionId: string;
  /** Client-generated id; retries and double-clicks reuse it. */
  id: string;
  toParticipantId?: string | null;
  body?: string;
  photoUrl?: string | null;
  context?: { position?: MapPosition | null; droneId?: string | null } | null;
}

export interface CreateMessageResponse {
  message: ChatMessage;
}
