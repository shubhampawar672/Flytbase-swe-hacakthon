import type { Server } from 'socket.io';
import { INCIDENT_CONFIG, INCIDENT_SOCKET_EVENTS } from '@cockpit/protocol';
import type { IncidentBroadcaster } from './router.js';
import type { IncidentStore } from './store.js';

function room(incidentId: string): string {
  return `incident:${incidentId}`;
}

function authString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function attachIncidentSocket(io: Server, store: IncidentStore): IncidentBroadcaster {
  const nsp = io.of(INCIDENT_CONFIG.namespace);
  const connections = new Map<string, number>();

  const broadcast = (incidentId: string) => {
    const state = store.stateForIncident(incidentId);
    if (state) nsp.to(room(incidentId)).emit(INCIDENT_SOCKET_EVENTS.STATE, state);
  };

  nsp.use((socket, next) => {
    const auth = socket.handshake.auth ?? {};
    const token = authString(auth.token);
    const sessionId = authString(auth.sessionId);
    const state = store.stateForToken(token);
    if (!state) return next(new Error('incident_not_found'));
    if (state.incident.status !== 'active') return next(new Error('incident_has_ended'));
    if (!store.hasParticipant(token, sessionId)) return next(new Error('join_required'));
    socket.data.incidentId = state.incident.id;
    socket.data.token = token;
    socket.data.sessionId = sessionId;
    next();
  });

  nsp.on('connection', (socket) => {
    const incidentId = socket.data.incidentId as string;
    const token = socket.data.token as string;
    const sessionId = socket.data.sessionId as string;
    const key = `${incidentId}:${sessionId}`;

    socket.join(room(incidentId));
    connections.set(key, (connections.get(key) ?? 0) + 1);
    const connected = store.markConnected(token, sessionId);
    if (connected?.changed) broadcast(incidentId);
    else socket.emit(INCIDENT_SOCKET_EVENTS.STATE, store.stateForIncident(incidentId));

    socket.on(INCIDENT_SOCKET_EVENTS.LEAVE, () => {
      connections.delete(key);
      const left = store.leaveIncident(token, sessionId);
      if (left.changed) broadcast(left.incidentId);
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
      if (disconnected?.changed) broadcast(disconnected.incidentId);
    });
  });

  return { broadcast };
}
