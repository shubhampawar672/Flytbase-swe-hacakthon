import { randomBytes, randomUUID } from 'node:crypto';
import {
  FRESHNESS,
  INCIDENT_CONFIG,
  MARKER_TYPES,
  evaluateFreshness,
  type ChatMessage,
  type IncidentDroneState,
  type IncidentEvent,
  type IncidentEventActor,
  type IncidentEventType,
  type IncidentHistory,
  type IncidentInfo,
  type IncidentLocation,
  type IncidentMarker,
  type IncidentState,
  type MapPosition,
  type MarkerKind,
  type MarkerType,
  type ParticipantRole,
  type ParticipantStatus,
  type ParticipantView,
} from '@cockpit/protocol';

export class IncidentNotFoundError extends Error {
  constructor() {
    super('incident not found');
    this.name = 'IncidentNotFoundError';
  }
}

export class IncidentEndedError extends Error {
  constructor() {
    super('incident has ended');
    this.name = 'IncidentEndedError';
  }
}

export class IncidentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentValidationError';
  }
}

export class IncidentForbiddenError extends Error {
  constructor(message = 'not allowed') {
    super(message);
    this.name = 'IncidentForbiddenError';
  }
}

interface StoredIncident extends IncidentInfo {
  token: string;
  ownerSessionId: string;
  nextSeq: number;
  location: IncidentLocation | null;
}

interface StoredParticipant extends ParticipantView {
  sessionId: string;
}

export interface JoinResult {
  incident: IncidentInfo;
  participant: ParticipantView;
  state: IncidentState;
  created: boolean;
  events: IncidentEvent[];
}

export interface CreateResult extends JoinResult {
  token: string;
}

export interface LocationResult {
  incidentId: string;
  location: IncidentLocation;
  event: IncidentEvent;
}

export interface MarkerResult {
  incidentId: string;
  marker: IncidentMarker;
  supersedes: string[];
  event: IncidentEvent | null;
  created: boolean;
}

export interface MessageResult {
  incidentId: string;
  message: ChatMessage;
  event: IncidentEvent | null;
  created: boolean;
}

export interface MarkerInput {
  id: unknown;
  kind: unknown;
  markerType?: unknown;
  label: unknown;
  position?: unknown;
  polygon?: unknown;
  context?: { droneId?: unknown } | null;
  supersedes?: unknown;
}

export interface MessageInput {
  id: unknown;
  toParticipantId?: unknown;
  body?: unknown;
  photoUrl?: unknown;
  context?: { position?: unknown; droneId?: unknown } | null;
}

export interface IncidentStoreOptions {
  now?: () => number;
  id?: () => string;
  token?: () => string;
}

function normalizeName(value: unknown, label: string, maxLength: number): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new IncidentValidationError(`${label} is required`);
  if (name.length > maxLength) throw new IncidentValidationError(`${label} must be ${maxLength} characters or fewer`);
  return name;
}

function numberInRange(value: unknown, min: number, max: number, label: string): number {
  const number = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new IncidentValidationError(`${label} must be between ${min} and ${max}`);
  }
  return number;
}

function clientId(value: unknown): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new IncidentValidationError('id is required');
  if (id.length > INCIDENT_CONFIG.clientIdMaxLength) {
    throw new IncidentValidationError(`id must be ${INCIDENT_CONFIG.clientIdMaxLength} characters or fewer`);
  }
  return id;
}

function requiredText(value: unknown, maxLength: number, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new IncidentValidationError(`${label} is required`);
  if (text.length > maxLength) throw new IncidentValidationError(`${label} must be ${maxLength} characters or fewer`);
  return text;
}

function optionalText(value: unknown, maxLength: number, label: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new IncidentValidationError(`${label} must be text`);
  const text = value.trim();
  if (text.length > maxLength) throw new IncidentValidationError(`${label} must be ${maxLength} characters or fewer`);
  return text;
}

function parsePosition(value: unknown, label: string): MapPosition {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    lat: numberInRange(record.lat, -90, 90, `${label} latitude`),
    lng: numberInRange(record.lng, -180, 180, `${label} longitude`),
  };
}

function parsePolygon(value: unknown): MapPosition[] {
  if (!Array.isArray(value)) throw new IncidentValidationError('Area points are required');
  if (value.length < INCIDENT_CONFIG.areaMinPoints) {
    throw new IncidentValidationError(`An area needs at least ${INCIDENT_CONFIG.areaMinPoints} points`);
  }
  return value.map((point, index) => parsePosition(point, `Area point ${index + 1}`));
}

function centroid(points: MapPosition[]): MapPosition {
  const total = points.reduce(
    (acc, point) => ({ lat: acc.lat + point.lat, lng: acc.lng + point.lng }),
    { lat: 0, lng: 0 },
  );
  return { lat: total.lat / points.length, lng: total.lng / points.length };
}

function markerKind(value: unknown): MarkerKind {
  if (value === 'point' || value === 'area') return value;
  throw new IncidentValidationError('Marker kind must be point or area');
}

function markerType(value: unknown): MarkerType {
  if (typeof value === 'string' && (MARKER_TYPES as string[]).includes(value)) return value as MarkerType;
  throw new IncidentValidationError(`Marker type must be one of: ${MARKER_TYPES.join(', ')}`);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function messageVisibleTo(message: ChatMessage, participantId: string | null | undefined): boolean {
  if (message.toParticipantId === null) return true;
  if (!participantId) return false;
  return message.fromParticipantId === participantId || message.toParticipantId === participantId;
}

function isLocation(value: unknown): value is IncidentLocation {
  if (!value || typeof value !== 'object') return false;
  const location = value as Record<string, unknown>;
  return (
    typeof location.lat === 'number' &&
    Number.isFinite(location.lat) &&
    typeof location.lng === 'number' &&
    Number.isFinite(location.lng) &&
    typeof location.updatedAt === 'number' &&
    typeof location.updatedBy === 'string'
  );
}

function isMarker(value: unknown): value is IncidentMarker {
  if (!value || typeof value !== 'object') return false;
  const marker = value as Record<string, unknown>;
  return (
    typeof marker.id === 'string' &&
    typeof marker.incidentId === 'string' &&
    (marker.kind === 'point' || marker.kind === 'area') &&
    typeof marker.label === 'string' &&
    (marker.status === 'current' || marker.status === 'superseded')
  );
}

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return (
    typeof message.id === 'string' &&
    typeof message.incidentId === 'string' &&
    typeof message.fromParticipantId === 'string' &&
    typeof message.sentAt === 'number'
  );
}

interface DroneRecord {
  deviceId: string;
  state: Record<string, unknown>;
  lastUpdateAt: number | null;
}

function publicIncident(incident: StoredIncident): IncidentInfo {
  return {
    id: incident.id,
    name: incident.name,
    status: incident.status,
    createdAt: incident.createdAt,
    ...(incident.endedAt === undefined ? {} : { endedAt: incident.endedAt }),
  };
}

function publicParticipant(participant: StoredParticipant): ParticipantView {
  return {
    id: participant.id,
    incidentId: participant.incidentId,
    name: participant.name,
    role: participant.role,
    status: participant.status,
    joinedAt: participant.joinedAt,
    lastSeenAt: participant.lastSeenAt,
  };
}

export class IncidentStore {
  private readonly incidents = new Map<string, StoredIncident>();
  private readonly incidentsByToken = new Map<string, StoredIncident>();
  private readonly participants = new Map<string, StoredParticipant[]>();
  private readonly events = new Map<string, IncidentEvent[]>();
  private readonly markers = new Map<string, Map<string, IncidentMarker>>();
  private readonly messages = new Map<string, ChatMessage[]>();

  private readonly drones = new Map<string, Map<string, DroneRecord>>();

  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly newToken: () => string;

  constructor(options: IncidentStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.newId = options.id ?? (() => randomUUID());
    this.newToken = options.token ?? (() => randomBytes(INCIDENT_CONFIG.tokenBytes).toString('base64url'));
  }

  createIncident(input: { name: unknown; ownerName: unknown; sessionId?: unknown }): CreateResult {
    const name = normalizeName(input.name, 'Incident name', INCIDENT_CONFIG.incidentNameMaxLength);
    const ownerName = normalizeName(input.ownerName, 'Your name', INCIDENT_CONFIG.displayNameMaxLength);
    const sessionId = this.sessionId(input.sessionId);
    const token = this.uniqueToken();
    const createdAt = this.now();
    const incident: StoredIncident = {
      id: this.newId(),
      token,
      name,
      status: 'active',
      createdAt,
      ownerSessionId: sessionId,
      nextSeq: 1,
      location: null,
    };
    const owner: StoredParticipant = {
      id: this.newId(),
      incidentId: incident.id,
      name: ownerName,
      role: 'owner',
      sessionId,
      status: 'joined',
      joinedAt: createdAt,
      lastSeenAt: createdAt,
    };

    this.incidents.set(incident.id, incident);
    this.incidentsByToken.set(token, incident);
    this.participants.set(incident.id, [owner]);
    this.events.set(incident.id, []);
    this.markers.set(incident.id, new Map());
    this.messages.set(incident.id, []);
    this.drones.set(incident.id, new Map());

    const events = [
      this.append(incident, 'incident_started', owner, { name, ownerParticipantId: owner.id }),
      this.append(incident, 'participant_joined', owner, { participantId: owner.id, name: owner.name, role: owner.role }),
    ];

    return {
      token,
      created: true,
      incident: publicIncident(incident),
      participant: publicParticipant(owner),
      state: this.state(incident, owner.id),
      events,
    };
  }

  joinIncident(input: { token: string; name: unknown; sessionId?: unknown }, opts: { allowDuplicateSession?: boolean } = {}): JoinResult {
    const incident = this.requireActiveIncident(input.token);
    const name = normalizeName(input.name, 'Your name', INCIDENT_CONFIG.displayNameMaxLength);
    const sessionId = this.sessionId(input.sessionId);
    const existing = opts.allowDuplicateSession
      ? undefined
      : this.participants.get(incident.id)?.find((p) => p.sessionId === sessionId);

    if (existing) {
      const events: IncidentEvent[] = [];
      if (existing.status === 'left') {
        existing.status = 'joined';
        existing.name = name;
        existing.lastSeenAt = this.now();
        events.push(
          this.append(incident, 'participant_joined', existing, {
            participantId: existing.id,
            name: existing.name,
            role: existing.role,
            rejoined: true,
          }),
        );
      } else {
        existing.lastSeenAt = this.now();
      }
      return {
        created: false,
        incident: publicIncident(incident),
        participant: publicParticipant(existing),
        state: this.state(incident, existing.id),
        events,
      };
    }

    const joinedAt = this.now();
    const participant: StoredParticipant = {
      id: this.newId(),
      incidentId: incident.id,
      name,
      role: 'participant',
      sessionId,
      status: 'joined',
      joinedAt,
      lastSeenAt: joinedAt,
    };
    this.participants.get(incident.id)?.push(participant);
    const event = this.append(incident, 'participant_joined', participant, {
      participantId: participant.id,
      name: participant.name,
      role: participant.role,
    });

    return {
      created: true,
      incident: publicIncident(incident),
      participant: publicParticipant(participant),
      state: this.state(incident, participant.id),
      events: [event],
    };
  }

  leaveIncident(token: string, sessionId: string): { incidentId: string; changed: boolean; event?: IncidentEvent } {
    const incident = this.findByToken(token);
    if (!incident) throw new IncidentNotFoundError();
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left') return { incidentId: incident.id, changed: false };

    participant.status = 'left';
    participant.lastSeenAt = this.now();
    const event = this.append(incident, 'participant_left', participant, {
      participantId: participant.id,
      reason: 'leave',
    });
    return { incidentId: incident.id, changed: true, event };
  }

  endIncident(token: string, sessionId: string): { incident: IncidentInfo; event: IncidentEvent } {
    const incident = this.requireActiveIncident(token);
    const participant = this.requireParticipant(incident.id, sessionId);
    if (participant.role !== 'owner') throw new IncidentForbiddenError('only the owner can end the incident');
    const endedAt = this.now();
    incident.status = 'ended';
    incident.endedAt = endedAt;
    participant.lastSeenAt = endedAt;
    const event = this.append(incident, 'incident_ended', participant, { endedAt });
    return { incident: publicIncident(incident), event };
  }

  hasParticipant(token: string, sessionId: string): boolean {
    const incident = this.findByToken(token);
    if (!incident) return false;
    const participant = this.findParticipant(incident.id, sessionId);
    return Boolean(participant && participant.status !== 'left');
  }

  markConnected(
    token: string,
    sessionId: string,
  ): { incidentId: string; changed: boolean; event?: IncidentEvent } | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left') return null;
    participant.lastSeenAt = this.now();
    if (participant.status === 'connected') return { incidentId: incident.id, changed: false };
    participant.status = 'connected';
    const event = this.append(incident, 'participant_connected', participant, { participantId: participant.id });
    return { incidentId: incident.id, changed: true, event };
  }

  markDisconnected(
    token: string,
    sessionId: string,
  ): { incidentId: string; changed: boolean; event?: IncidentEvent } | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left' || participant.status === 'disconnected') return null;
    participant.status = 'disconnected';
    participant.lastSeenAt = this.now();
    const event = this.append(incident, 'participant_disconnected', participant, {
      participantId: participant.id,
      reason: 'disconnect',
    });
    return { incidentId: incident.id, changed: true, event };
  }

  setLocation(token: string, sessionId: string, input: { lat: unknown; lng: unknown }): LocationResult {
    const incident = this.requireActiveIncident(token);
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left') throw new IncidentForbiddenError('join required');
    if (participant.role !== 'owner') throw new IncidentForbiddenError('only the owner can set the incident location');

    const lat = numberInRange(input.lat, -90, 90, 'Latitude');
    const lng = numberInRange(input.lng, -180, 180, 'Longitude');
    const updatedAt = this.now();
    const location: IncidentLocation = { lat, lng, updatedAt, updatedBy: participant.id };
    incident.location = location;
    participant.lastSeenAt = updatedAt;
    const event = this.append(incident, 'incident_location_updated', participant, { location });
    return { incidentId: incident.id, location, event };
  }

  createMarker(token: string, sessionId: string, input: MarkerInput): MarkerResult {
    const incident = this.requireActiveIncident(token);
    const participant = this.requireParticipant(incident.id, sessionId);
    const id = clientId(input.id);
    const byId = this.markers.get(incident.id) ?? new Map<string, IncidentMarker>();
    this.markers.set(incident.id, byId);

    const existing = byId.get(id);
    if (existing) {
      return {
        incidentId: incident.id,
        marker: clone(existing),
        supersedes: existing.supersedesId ? [existing.supersedesId] : [],
        event: null,
        created: false,
      };
    }

    const kind = markerKind(input.kind);
    const type = kind === 'point' ? markerType(input.markerType) : null;
    const label = requiredText(input.label, INCIDENT_CONFIG.markerLabelMaxLength, 'Label');
    const droneId = optionalText(input.context?.droneId, 80, 'Drone') || null;

    let position: MapPosition | null = null;
    let polygon: MapPosition[] | null = null;
    if (kind === 'point') {
      position = parsePosition(input.position, 'Marker');
    } else {
      polygon = parsePolygon(input.polygon);
    }

    const supersedes: string[] = [];
    let version = 1;
    const supersedesValue = typeof input.supersedes === 'string' ? input.supersedes.trim() : '';
    if (supersedesValue) {
      const previous = byId.get(supersedesValue);
      if (!previous) throw new IncidentValidationError('Area to replace was not found');
      if (previous.kind !== 'area') throw new IncidentValidationError('Only areas can be replaced');
      if (previous.createdBy !== participant.id) {
        throw new IncidentForbiddenError('only the author can replace this area');
      }
      if (previous.status !== 'current') throw new IncidentValidationError('Area is no longer current');
      previous.status = 'superseded';
      supersedes.push(previous.id);
      version = previous.version + 1;
    }

    const createdAt = this.now();
    const marker: IncidentMarker = {
      id,
      incidentId: incident.id,
      kind,
      markerType: type,
      label,
      position,
      polygon,
      context: { position: position ?? (polygon ? centroid(polygon) : null), droneId },
      status: 'current',
      version,
      ...(supersedes[0] ? { supersedesId: supersedes[0] } : {}),
      createdBy: participant.id,
      createdByName: participant.name,
      createdAt,
    };

    byId.set(id, marker);
    participant.lastSeenAt = createdAt;
    const event = this.append(incident, 'marker_upserted', participant, {
      marker: clone(marker),
      supersedes,
    });
    return { incidentId: incident.id, marker: clone(marker), supersedes, event, created: true };
  }

  createMessage(token: string, sessionId: string, input: MessageInput): MessageResult {
    const incident = this.requireActiveIncident(token);
    const participant = this.requireParticipant(incident.id, sessionId);
    const id = clientId(input.id);
    const list = this.messages.get(incident.id) ?? [];
    this.messages.set(incident.id, list);

    const existing = list.find((message) => message.id === id);
    if (existing) {
      return { incidentId: incident.id, message: clone(existing), event: null, created: false };
    }

    const body = optionalText(input.body, INCIDENT_CONFIG.messageBodyMaxLength, 'Message');
    const photoUrl = optionalText(input.photoUrl, INCIDENT_CONFIG.photoUrlMaxLength, 'Photo URL');
    if (!body && !photoUrl) throw new IncidentValidationError('Message text or photo URL is required');

    let toParticipantId: string | null = null;
    let toName: string | undefined;
    const recipientValue = typeof input.toParticipantId === 'string' ? input.toParticipantId.trim() : '';
    if (recipientValue) {
      const target = this.participants.get(incident.id)?.find((p) => p.id === recipientValue && p.status !== 'left');
      if (!target) throw new IncidentValidationError('Recipient is not part of this incident');
      toParticipantId = target.id;
      toName = target.name;
    }

    const droneId = optionalText(input.context?.droneId, 80, 'Drone') || null;
    const position = input.context?.position ? parsePosition(input.context.position, 'Context') : null;
    const sentAt = this.now();
    const deliveredAt = this.deliveredAt(incident.id, participant.id, toParticipantId, sentAt);
    const message: ChatMessage = {
      id,
      incidentId: incident.id,
      fromParticipantId: participant.id,
      fromName: participant.name,
      toParticipantId,
      ...(toName ? { toName } : {}),
      body,
      ...(photoUrl ? { photoUrl } : {}),
      context: { position, droneId },
      sentAt,
      deliveredAt,
    };

    list.push(message);
    participant.lastSeenAt = sentAt;
    const event = this.append(incident, 'chat_message', participant, { message: clone(message) });
    return { incidentId: incident.id, message: clone(message), event, created: true };
  }

  participantIdForToken(token: string, sessionId: string): string | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const participant = this.findParticipant(incident.id, sessionId);
    return participant && participant.status !== 'left' ? participant.id : null;
  }

  canSeeEvent(event: IncidentEvent, participantId: string | null | undefined): boolean {
    if (event.type !== 'chat_message') return true;
    const message = event.payload.message as ChatMessage | undefined;
    if (!message || typeof message !== 'object') return true;
    return messageVisibleTo(message, participantId);
  }

  noteDroneTelemetry(deviceId: string, payload: unknown): void {
    if (typeof deviceId !== 'string' || !deviceId) return;
    const at = this.now();
    for (const incident of this.incidents.values()) {
      if (incident.status !== 'active') continue;
      const byDevice = this.drones.get(incident.id) ?? new Map<string, DroneRecord>();
      this.drones.set(incident.id, byDevice);
      const record = byDevice.get(deviceId) ?? { deviceId, state: {}, lastUpdateAt: null };
      const value = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : { value: payload };
      record.state = { ...record.state, ...clone(value) };
      record.lastUpdateAt = at;
      byDevice.set(deviceId, record);
    }
  }

  stateForToken(token: string, participantId?: string | null): IncidentState | null {
    const incident = this.findByToken(token);
    return incident ? this.state(incident, participantId ?? null) : null;
  }

  stateForIncident(incidentId: string, participantId?: string | null): IncidentState | null {
    const incident = this.incidents.get(incidentId);
    return incident ? this.state(incident, participantId ?? null) : null;
  }

  snapshotForToken(token: string, participantId?: string | null): IncidentState | null {
    const incident = this.findByToken(token);
    return incident ? this.snapshotFromLog(incident, participantId ?? null) : null;
  }

  snapshotForIncident(incidentId: string, participantId?: string | null): IncidentState | null {
    const incident = this.incidents.get(incidentId);
    return incident ? this.snapshotFromLog(incident, participantId ?? null) : null;
  }

  historyForToken(token: string, participantId?: string | null): IncidentHistory | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const snapshot = this.snapshotFromLog(incident, participantId ?? null);
    const markers = [...(this.markers.get(incident.id)?.values() ?? [])];
    const messages = (this.messages.get(incident.id) ?? []).filter((m) => messageVisibleTo(m, participantId ?? null));
    return {
      incident: publicIncident(incident),
      participants: snapshot.participants,
      startTime: incident.createdAt,
      endTime: incident.endedAt ?? null,
      itemCount: markers.length + messages.length,
      snapshot,
    };
  }

  eventsForToken(token: string): IncidentEvent[] | null {
    const incident = this.findByToken(token);
    return incident ? [...(this.events.get(incident.id) ?? [])] : null;
  }

  eventsForIncident(incidentId: string): IncidentEvent[] {
    return [...(this.events.get(incidentId) ?? [])];
  }

  private state(incident: StoredIncident, viewerParticipantId: string | null = null): IncidentState {
    return this.snapshotFromLog(incident, viewerParticipantId);
  }

  private snapshotFromLog(incident: StoredIncident, viewerParticipantId: string | null): IncidentState {
    const events = this.events.get(incident.id) ?? [];
    const participants = new Map<string, ParticipantView>();
    let location: IncidentLocation | null = null;
    const markerMap = new Map<string, IncidentMarker>();
    const messages: ChatMessage[] = [];
    let status: IncidentInfo['status'] = 'active';
    let endedAt: number | undefined;
    let lastSeq = 0;

    for (const event of events) {
      lastSeq = event.seq;
      switch (event.type) {
        case 'incident_started':
          status = 'active';
          break;
        case 'incident_ended': {
          status = 'ended';
          const at = event.payload.endedAt;
          endedAt = typeof at === 'number' ? at : event.timestamp;
          break;
        }
        case 'incident_location_updated':
          if (isLocation(event.payload.location)) location = clone(event.payload.location);
          break;
        case 'participant_joined': {
          const id = typeof event.payload.participantId === 'string' ? event.payload.participantId : '';
          if (!id) break;
          const existing = participants.get(id);
          const name = typeof event.payload.name === 'string' ? event.payload.name : existing?.name ?? 'Participant';
          const role = event.payload.role === 'owner' ? 'owner' : (existing?.role ?? 'participant');
          participants.set(id, {
            id,
            incidentId: incident.id,
            name,
            role,
            status: 'joined',
            joinedAt: existing?.joinedAt ?? event.timestamp,
            lastSeenAt: event.timestamp,
          });
          break;
        }
        case 'participant_connected':
        case 'participant_disconnected':
        case 'participant_left': {
          const id = typeof event.payload.participantId === 'string' ? event.payload.participantId : '';
          const existing = participants.get(id);
          if (!existing) break;
          existing.status =
            event.type === 'participant_connected'
              ? 'connected'
              : event.type === 'participant_disconnected'
                ? 'disconnected'
                : 'left';
          existing.lastSeenAt = event.timestamp;
          break;
        }
        case 'marker_upserted': {
          const marker = event.payload.marker;
          if (!isMarker(marker)) break;
          const supersedes = Array.isArray(event.payload.supersedes)
            ? event.payload.supersedes.filter((id): id is string => typeof id === 'string')
            : [];
          for (const sid of supersedes) {
            const prev = markerMap.get(sid);
            if (prev) markerMap.set(sid, { ...prev, status: 'superseded' });
          }
          markerMap.set(marker.id, clone(marker));
          break;
        }
        case 'marker_deleted': {
          const id = typeof event.payload.markerId === 'string' ? event.payload.markerId : '';
          const prev = markerMap.get(id);
          if (prev) markerMap.set(id, { ...prev, status: 'superseded' });
          break;
        }
        case 'chat_message': {
          const message = event.payload.message;
          if (!isMessage(message)) break;
          if (!messageVisibleTo(message, viewerParticipantId)) break;
          const idx = messages.findIndex((m) => m.id === message.id);
          if (idx >= 0) messages[idx] = clone(message);
          else messages.push(clone(message));
          break;
        }
        default:
          break;
      }
    }

    const participantList = [...participants.values()].sort((a, b) => {
      if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
    const markers = [...markerMap.values()].filter((m) => m.status === 'current').map((m) => clone(m));
    const recentMessages = messages.slice(-20).map((m) => clone(m));
    const recentEvents = events.filter((e) => this.canSeeEvent(e, viewerParticipantId)).slice(-20).map((e) => clone(e));
    const drones = this.droneStatesForIncident(incident.id);
    const incidentInfo: IncidentInfo = {
      id: incident.id,
      name: incident.name,
      status,
      createdAt: incident.createdAt,
      ...(endedAt === undefined ? {} : { endedAt }),
    };

    return {
      incident: incidentInfo,
      participants: participantList,
      location,
      markers,
      messages: recentMessages,
      recentEvents,
      drones,
      lastSeq,
      serverTime: this.now(),
    };
  }

  private droneStatesForIncident(incidentId: string): IncidentDroneState[] {
    const byDevice = this.drones.get(incidentId);
    if (!byDevice) return [];
    const now = this.now();
    return [...byDevice.values()]
      .sort((a, b) => a.deviceId.localeCompare(b.deviceId))
      .map((record) => {
        const ageMs = record.lastUpdateAt == null ? Number.POSITIVE_INFINITY : Math.max(0, now - record.lastUpdateAt);
        return {
          deviceId: record.deviceId,
          state: clone(record.state),
          lastUpdateAt: record.lastUpdateAt,
          freshness: evaluateFreshness({ lastUpdateAt: record.lastUpdateAt, now, sourceAvailable: record.lastUpdateAt !== null, disconnected: false, source: 'telemetry' }),
        } as IncidentDroneState & { ageMs?: number };
      })
      .map(({ deviceId, state, lastUpdateAt, freshness }) => ({ deviceId, state, lastUpdateAt, freshness }));
  }

  private requireParticipant(incidentId: string, sessionId: string): StoredParticipant {
    const participant = this.findParticipant(incidentId, sessionId);
    if (!participant || participant.status === 'left') throw new IncidentForbiddenError('join required');
    return participant;
  }

  private deliveredAt(
    incidentId: string,
    fromParticipantId: string,
    toParticipantId: string | null,
    at: number,
  ): number | null {
    const participants = this.participants.get(incidentId) ?? [];
    if (toParticipantId) {
      const target = participants.find((participant) => participant.id === toParticipantId);
      return target?.status === 'connected' ? at : null;
    }
    return participants.some(
      (participant) => participant.id !== fromParticipantId && participant.status === 'connected',
    )
      ? at
      : null;
  }

  private append(
    incident: StoredIncident,
    type: IncidentEventType,
    actor: StoredParticipant,
    payload: Record<string, unknown>,
  ): IncidentEvent {
    const actorRef: IncidentEventActor = { sessionId: actor.sessionId, participantId: actor.id };
    const event: IncidentEvent = {
      id: this.newId(),
      incidentId: incident.id,
      seq: incident.nextSeq++,
      type,
      actor: actorRef,
      timestamp: this.now(),
      payload,
    };
    const list = this.events.get(incident.id);
    if (list) list.push(event);
    else this.events.set(incident.id, [event]);
    return event;
  }

  private findByToken(token: string): StoredIncident | undefined {
    if (typeof token !== 'string' || token.length === 0) return undefined;
    return this.incidentsByToken.get(token);
  }

  private requireActiveIncident(token: string): StoredIncident {
    const incident = this.findByToken(token);
    if (!incident) throw new IncidentNotFoundError();
    if (incident.status === 'ended') throw new IncidentEndedError();
    return incident;
  }

  private findParticipant(incidentId: string, sessionId: string): StoredParticipant | undefined {
    return this.participants.get(incidentId)?.find((p) => p.sessionId === sessionId);
  }

  private uniqueToken(): string {
    for (let i = 0; i < 10; i++) {
      const token = this.newToken();
      if (typeof token === 'string' && token.length > 0 && !this.incidentsByToken.has(token)) return token;
    }
    throw new Error('could not generate an incident token');
  }

  private sessionId(value: unknown): string {
    if (typeof value === 'string' && value.trim()) return value.trim();
    return this.newId();
  }
}
