import type {
  ChatMessage,
  IncidentEvent,
  IncidentLocation,
  IncidentMarker,
  IncidentState,
  ParticipantStatus,
  ParticipantView,
} from '@cockpit/protocol';

function sortParticipants(participants: ParticipantView[]): ParticipantView[] {
  return [...participants].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
    return a.joinedAt - b.joinedAt;
  });
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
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

function participantFromEvent(event: IncidentEvent, state: IncidentState): ParticipantView | null {
  const id = stringValue(event.payload.participantId);
  if (!id) return null;
  const name = stringValue(event.payload.name) || 'Participant';
  const role = event.payload.role === 'owner' ? 'owner' : 'participant';
  return {
    id,
    incidentId: state.incident.id,
    name,
    role,
    status: 'joined',
    joinedAt: event.timestamp,
    lastSeenAt: event.timestamp,
  };
}

function withStatus(state: IncidentState, event: IncidentEvent, status: ParticipantStatus): ParticipantView[] {
  const id = stringValue(event.payload.participantId);
  if (!id) return state.participants;
  return state.participants.map((participant) =>
    participant.id === id ? { ...participant, status, lastSeenAt: event.timestamp } : participant,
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

/** Upsert a marker by id and mark any superseded versions. Never duplicates on replay. */
export function upsertMarkers(
  markers: IncidentMarker[],
  incoming: IncidentMarker,
  supersedes: string[] = [],
): IncidentMarker[] {
  const replaced = new Set(supersedes);
  const next = markers.map((marker) =>
    replaced.has(marker.id) ? { ...marker, status: 'superseded' as const } : marker,
  );
  const index = next.findIndex((marker) => marker.id === incoming.id);
  if (index >= 0) next[index] = incoming;
  else next.push(incoming);
  return next;
}

/** Upsert a message by id. Never duplicates on replay or retry. */
export function upsertMessages(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const index = messages.findIndex((message) => message.id === incoming.id);
  if (index < 0) return [...messages, incoming];
  const next = [...messages];
  next[index] = incoming;
  return next;
}

/** Merge a REST marker response into local state before the socket echo arrives. */
export function applyMarkerResult(
  state: IncidentState,
  marker: IncidentMarker,
  supersedes: string[],
): IncidentState {
  return { ...state, markers: upsertMarkers(state.markers, marker, supersedes) };
}

/** Merge a REST message response into local state before the socket echo arrives. */
export function applyMessageResult(state: IncidentState, message: ChatMessage): IncidentState {
  return { ...state, messages: upsertMessages(state.messages, message) };
}

/**
 * Apply one append-only incident event to a snapshot.
 * The sequence guard makes replay, live delivery and duplicate delivery idempotent.
 */
export function applyIncidentEvent(state: IncidentState, event: IncidentEvent): IncidentState {
  if (!event || event.incidentId !== state.incident.id) return state;
  if (!Number.isInteger(event.seq) || event.seq <= state.lastSeq) return state;

  let participants = state.participants;
  let location = state.location;
  let markers = state.markers;
  let messages = state.messages;
  let recentEvents: IncidentEvent[] = state.recentEvents || [];

  switch (event.type) {
    case 'participant_joined': {
      const incoming = participantFromEvent(event, state);
      if (incoming) {
        const existing = participants.some((participant) => participant.id === incoming.id);
        participants = sortParticipants(
          existing
            ? participants.map((participant) =>
                participant.id === incoming.id
                  ? {                      ...participant,
                      name: incoming.name,
                      role: incoming.role,
                      status: 'joined' as const,
                      lastSeenAt: event.timestamp,
                    }
                  : participant,
              )
            : [...participants, incoming],
        );
      }
      break;
    }
    case 'participant_connected':
      participants = withStatus(state, event, 'connected');
      break;
    case 'participant_disconnected':
      participants = withStatus(state, event, 'disconnected');
      break;
    case 'participant_left':
      participants = withStatus(state, event, 'left');
      break;
    case 'incident_location_updated':
      if (isLocation(event.payload.location)) location = event.payload.location;
      break;
    case 'marker_upserted': {
      if (isMarker(event.payload.marker)) {
        const supersedes = Array.isArray(event.payload.supersedes)
          ? event.payload.supersedes.filter((id): id is string => typeof id === 'string')
          : [];
        markers = upsertMarkers(markers, event.payload.marker, supersedes);
      }
      break;
    }
    case 'marker_deleted': {
      const id = stringValue(event.payload.markerId);
      if (id) markers = markers.map((marker) => (marker.id === id ? { ...marker, status: 'superseded' as const } : marker));
      break;
    }
    case 'chat_message':
      if (isMessage(event.payload.message)) messages = upsertMessages(messages, event.payload.message);
      break;
    case 'incident_event':
      recentEvents = [...recentEvents, event].slice(-20);
      break;
    default:
      break;
  }

  return {
    ...state,
    participants,
    location,
    markers,
    messages,
    recentEvents,
    lastSeq: event.seq,
    serverTime: Math.max(state.serverTime, event.timestamp),
  };
}

/** Keep the newest snapshot; never regress if an older snapshot arrives late. */
export function acceptIncidentState(current: IncidentState | null, incoming: IncidentState): IncidentState {
  if (!current) return incoming;
  return incoming.lastSeq >= current.lastSeq ? incoming : current;
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatClock(epoch: number): string {
  return new Date(epoch).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatCoordinates(lat: number, lng: number, decimals: number): string {
  return `${lat.toFixed(decimals)}, ${lng.toFixed(decimals)}`;
}