import { io, type Socket } from 'socket.io-client';
import { INCIDENT_CONFIG, INCIDENT_SOCKET_EVENTS, type IncidentEvent, type IncidentState } from '@cockpit/protocol';
import type { SocketStatus } from './socket-client';

type StateHandler = (state: IncidentState) => void;
type EventHandler = (event: IncidentEvent) => void;
type StatusHandler = (status: SocketStatus) => void;

export class IncidentSocketClient {
  status: SocketStatus = 'disconnected';

  private socket: Socket | null = null;
  private afterSeq = 0;
  private stateHandlers = new Set<StateHandler>();
  private eventHandlers = new Set<EventHandler>();
  private statusHandlers = new Set<StatusHandler>();

  connect(url: string, token: string, sessionId: string, afterSeq = this.afterSeq): void {
    if (this.socket) this.disconnect();
    this.afterSeq = Math.max(0, Math.floor(afterSeq));
    this.setStatus('connecting');
    const socket = io(`${url}${INCIDENT_CONFIG.namespace}`, {
      auth: { token, sessionId, afterSeq: this.afterSeq },
      reconnection: true,
      reconnectionDelay: INCIDENT_CONFIG.socketReconnectDelayMs,
      reconnectionDelayMax: INCIDENT_CONFIG.socketReconnectDelayMaxMs,
    });
    this.socket = socket;

    socket.on('connect', () => {
      // socket.io reuses auth on reconnection; keep it at the latest applied sequence.
      socket.auth = { ...(socket.auth as Record<string, unknown>), afterSeq: this.afterSeq };
      this.setStatus('connected');
    });

    socket.on(INCIDENT_SOCKET_EVENTS.STATE, (payload: IncidentState) => {
      for (const handler of this.stateHandlers) handler(payload);
    });

    socket.on(INCIDENT_SOCKET_EVENTS.EVENT, (payload: IncidentEvent) => {
      for (const handler of this.eventHandlers) handler(payload);
    });

    socket.on('connect_error', () => {
      this.setStatus('reconnecting');
      if (!socket.active) {
        setTimeout(() => {
          if (this.socket === socket && !socket.connected) socket.connect();
        }, INCIDENT_CONFIG.socketRejectedRetryMs);
      }
    });

    socket.on('disconnect', (reason: string) => {
      if (reason === 'io client disconnect') {
        this.setStatus('disconnected');
        return;
      }
      this.setStatus('reconnecting');
      if (reason === 'io server disconnect') {
        setTimeout(() => {
          if (this.socket === socket) socket.connect();
        }, INCIDENT_CONFIG.socketServerKickRetryMs);
      }
    });

    socket.io.on('reconnect_failed', () => this.setStatus('disconnected'));
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.setStatus('disconnected');
  }

  onState(handler: StateHandler): () => void {
    this.stateHandlers.add(handler);
    return () => {
      this.stateHandlers.delete(handler);
    };
  }

  onEvent(handler: EventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  setAfterSeq(seq: number): void {
    if (!Number.isInteger(seq) || seq < 0) return;
    this.afterSeq = seq;
    if (this.socket) {
      this.socket.auth = { ...(this.socket.auth as Record<string, unknown>), afterSeq: seq };
    }
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  private setStatus(status: SocketStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const handler of this.statusHandlers) handler(status);
  }
}

export const incidentSocket = new IncidentSocketClient();
