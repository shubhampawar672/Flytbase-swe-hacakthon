import { randomBytes, randomUUID } from 'node:crypto';
import {
  INCIDENT_CONFIG,
  type IncidentEvent,
  type IncidentEventActor,
  type IncidentEventType,
  type IncidentInfo,
  type IncidentState,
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

interface StoredIncident extends IncidentInfo {
  token: string;
  ownerSessionId: string;
  nextSeq: number;
}

interface StoredParticipant extends ParticipantView {
  sessionId: string;
}

export interface JoinResult {
  incident: IncidentInfo;
  participant: ParticipantView;
  state: IncidentState;
  created: boolean;
}

export interface CreateResult extends JoinResult {
  token: string;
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

    this.append(incident, 'incident_started', owner, { name, ownerParticipantId: owner.id });
    this.append(incident, 'participant_joined', owner, { participantId: owner.id, name: owner.name, role: owner.role });

    return {
      token,
      created: true,
      incident: publicIncident(incident),
      participant: publicParticipant(owner),
      state: this.state(incident),
    };
  }

  joinIncident(input: { token: string; name: unknown; sessionId?: unknown }): JoinResult {
    const incident = this.requireActiveIncident(input.token);
    const name = normalizeName(input.name, 'Your name', INCIDENT_CONFIG.displayNameMaxLength);
    const sessionId = this.sessionId(input.sessionId);
    const existing = this.participants.get(incident.id)?.find((p) => p.sessionId === sessionId);

    if (existing) {
      if (existing.status === 'left') {
        existing.status = 'joined';
        existing.name = name;
        existing.lastSeenAt = this.now();
        this.append(incident, 'participant_joined', existing, {
          participantId: existing.id,
          name: existing.name,
          role: existing.role,
          rejoined: true,
        });
      } else {
        existing.lastSeenAt = this.now();
      }
      return {
        created: false,
        incident: publicIncident(incident),
        participant: publicParticipant(existing),
        state: this.state(incident),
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
    this.append(incident, 'participant_joined', participant, {
      participantId: participant.id,
      name: participant.name,
      role: participant.role,
    });

    return {
      created: true,
      incident: publicIncident(incident),
      participant: publicParticipant(participant),
      state: this.state(incident),
    };
  }

  leaveIncident(token: string, sessionId: string): { incidentId: string; changed: boolean } {
    const incident = this.findByToken(token);
    if (!incident) throw new IncidentNotFoundError();
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left') return { incidentId: incident.id, changed: false };

    participant.status = 'left';
    participant.lastSeenAt = this.now();
    this.append(incident, 'participant_left', participant, {
      participantId: participant.id,
      reason: 'leave',
    });
    return { incidentId: incident.id, changed: true };
  }

  hasParticipant(token: string, sessionId: string): boolean {
    const incident = this.findByToken(token);
    if (!incident) return false;
    const participant = this.findParticipant(incident.id, sessionId);
    return Boolean(participant && participant.status !== 'left');
  }

  markConnected(token: string, sessionId: string): { incidentId: string; changed: boolean } | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left') return null;
    participant.lastSeenAt = this.now();
    if (participant.status === 'connected') return { incidentId: incident.id, changed: false };
    participant.status = 'connected';
    this.append(incident, 'participant_connected', participant, { participantId: participant.id });
    return { incidentId: incident.id, changed: true };
  }

  markDisconnected(token: string, sessionId: string): { incidentId: string; changed: boolean } | null {
    const incident = this.findByToken(token);
    if (!incident) return null;
    const participant = this.findParticipant(incident.id, sessionId);
    if (!participant || participant.status === 'left' || participant.status === 'disconnected') return null;
    participant.status = 'disconnected';
    participant.lastSeenAt = this.now();
    this.append(incident, 'participant_disconnected', participant, {
      participantId: participant.id,
      reason: 'disconnect',
    });
    return { incidentId: incident.id, changed: true };
  }

  stateForToken(token: string): IncidentState | null {
    const incident = this.findByToken(token);
    return incident ? this.state(incident) : null;
  }

  stateForIncident(incidentId: string): IncidentState | null {
    const incident = this.incidents.get(incidentId);
    return incident ? this.state(incident) : null;
  }

  eventsForToken(token: string): IncidentEvent[] | null {
    const incident = this.findByToken(token);
    return incident ? [...(this.events.get(incident.id) ?? [])] : null;
  }

  eventsForIncident(incidentId: string): IncidentEvent[] {
    return [...(this.events.get(incidentId) ?? [])];
  }

  private state(incident: StoredIncident): IncidentState {
    const participants = [...(this.participants.get(incident.id) ?? [])].sort((a, b) => {
      if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
    return {
      incident: publicIncident(incident),
      participants: participants.map(publicParticipant),
    };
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
