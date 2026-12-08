import type { Server } from 'socket.io';
import { INCIDENT_CONFIG, INCIDENT_SOCKET_EVENTS, type ChatMessage, type IncidentEvent } from '@cockpit/protocol';
import type { IncidentBroadcaster } from './router.js';
import type { IncidentStore } from './store.js';

function room(incidentId: string): string {
  return `incident:${incidentId}`;
}

function participantRoom(incidentId: string, participantId: string): string {
  return `incident:${incidentId}:participant:${participantId}`;
}

function authString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function authSeq(value: unknown): number {
  const seq = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(seq) && seq > 0 ? seq : 0;
}

export function attachIncidentSocket(io: Server, store: IncidentStore): IncidentBroadcaster {
  const nsp = io.of(INCIDENT_CONFIG.namespace);
  const connections = new Map<string, number>();

  const emitEvents = (incidentId: string, events: IncidentEvent[] = []) => {
    for (const event of events) {
      if (event.type === 'chat_message') {
        const message = event.payload.message as ChatMessage | undefined;
        if (message && typeof message === 'object' && message.toParticipantId) {
          // Direct messages go only to the sender's and recipient's participant rooms.
          nsp
            .to(participantRoom(incidentId, message.fromParticipantId))
            .to(participantRoom(incidentId, message.toParticipantId))
            .emit(INCIDENT_SOCKET_EVENTS.EVENT, event);
          continue;
        }
      }
      nsp.to(room(incidentId)).emit(INCIDENT_SOCKET_EVENTS.EVENT, event);
    }
  };

  nsp.use((socket, next) => {
    const auth = socket.handshake.auth ?? {};
    const token = authString(auth.token);
    const sessionId = authString(auth.sessionId);
    const state = store.stateForToken(token);
    if (!state) return next(new Error('incident_not_found'));
    if (state.incident.status !== 'active') return next(new Error('incident_has_ended'));
    const participantId = store.participantIdForToken(token, sessionId);
    if (!participantId) return next(new Error('join_required'));
    socket.data.incidentId = state.incident.id;
    socket.data.token = token;
    socket.data.sessionId = sessionId;
    socket.data.participantId = participantId;
    socket.data.afterSeq = authSeq(auth.afterSeq);
    next();
  });

  nsp.on('connection', (socket) => {
    const incidentId = socket.data.incidentId as string;
    const token = socket.data.token as string;
    const sessionId = socket.data.sessionId as string;
    const participantId = socket.data.participantId as string;
    const afterSeq = socket.data.afterSeq as number;
    const key = `${incidentId}:${sessionId}`;

    socket.join(room(incidentId));
    socket.join(participantRoom(incidentId, participantId));
    connections.set(key, (connections.get(key) ?? 0) + 1);

    // Replay missed events before the connected event so a reconnecting tab catches up in order.
    const lastSeq = store.stateForIncident(incidentId)?.lastSeq ?? 0;
    if (afterSeq > 0 && afterSeq <= lastSeq) {
      for (const event of store.eventsForIncident(incidentId)) {
        if (event.seq > afterSeq && store.canSeeEvent(event, participantId)) {
          socket.emit(INCIDENT_SOCKET_EVENTS.EVENT, event);
        }
      }
    } else if (afterSeq > lastSeq) {
      const state = store.stateForIncident(incidentId, participantId);
      if (state) socket.emit(INCIDENT_SOCKET_EVENTS.STATE, state);
    }

    const connected = store.markConnected(token, sessionId);
    if (connected?.event) emitEvents(incidentId, [connected.event]);

    // A client with no sequence yet gets a current snapshot (including its connected status).
    if (afterSeq <= 0) {
      const state = store.stateForIncident(incidentId, participantId);
      if (state) socket.emit(INCIDENT_SOCKET_EVENTS.STATE, state);
    }

    socket.on(INCIDENT_SOCKET_EVENTS.LEAVE, () => {
      connections.delete(key);
      const left = store.leaveIncident(token, sessionId);
      if (left.event) emitEvents(left.incidentId, [left.event]);
      socket.leave(room(incidentId));
      socket.disconnect(true);
    });

    socket.on('disconnect', () => {
      const remaining = Math.max(0, (connections.get(key) ?? 1) - 1);
      if (remaining > 0) {
        connections.set(key, remaining);
        return;
      }
      connections.delete(key);
      const disconnected = store.markDisconnected(token, sessionId);
      if (disconnected?.event) emitEvents(disconnected.incidentId, [disconnected.event]);
    });
  });

  return { broadcast: emitEvents };
}
