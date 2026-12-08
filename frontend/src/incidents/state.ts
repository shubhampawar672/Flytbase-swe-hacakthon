import type {
  IncidentEvent,
  IncidentLocation,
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

/**
 * Apply one append-only incident event to a snapshot.
 * The sequence guard makes replay, live delivery and duplicate delivery idempotent.
 */
export function applyIncidentEvent(state: IncidentState, event: IncidentEvent): IncidentState {
  if (!event || event.incidentId !== state.incident.id) return state;
  if (!Number.isInteger(event.seq) || event.seq <= state.lastSeq) return state;

  let participants = state.participants;
  let location = state.location;

  switch (event.type) {
    case 'participant_joined': {
      const incoming = participantFromEvent(event, state);
      if (incoming) {
        const existing = participants.some((participant) => participant.id === incoming.id);
        participants = sortParticipants(
          existing
            ? participants.map((participant) =>
                participant.id === incoming.id
                  ? {
                      ...participant,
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
    default:
      break;
  }

  return {
    ...state,
    participants,
    location,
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
