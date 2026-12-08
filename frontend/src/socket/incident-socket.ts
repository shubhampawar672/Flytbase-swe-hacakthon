import { io, type Socket } from 'socket.io-client';
import { INCIDENT_CONFIG, INCIDENT_SOCKET_EVENTS, type IncidentState } from '@cockpit/protocol';
import type { SocketStatus } from './socket-client';

type StateHandler = (state: IncidentState) => void;
type StatusHandler = (status: SocketStatus) => void;

export class IncidentSocketClient {
  status: SocketStatus = 'disconnected';

  private socket: Socket | null = null;
  private stateHandlers = new Set<StateHandler>();
  private statusHandlers = new Set<StatusHandler>();

  connect(url: string, token: string, sessionId: string): void {
    if (this.socket) this.disconnect();
    this.setStatus('connecting');
    const socket = io(`${url}${INCIDENT_CONFIG.namespace}`, {
      auth: { token, sessionId },
      reconnection: true,
      reconnectionDelay: INCIDENT_CONFIG.socketReconnectDelayMs,
      reconnectionDelayMax: INCIDENT_CONFIG.socketReconnectDelayMaxMs,
    });
    this.socket = socket;

    socket.on('connect', () => this.setStatus('connected'));

    socket.on(INCIDENT_SOCKET_EVENTS.STATE, (payload: IncidentState) => {
      for (const handler of this.stateHandlers) handler(payload);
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
