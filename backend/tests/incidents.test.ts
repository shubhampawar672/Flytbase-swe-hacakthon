import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { IncidentState } from '@cockpit/protocol';
import { INCIDENT_CONFIG, INCIDENT_SOCKET_EVENTS } from '@cockpit/protocol';
import { createApp } from '../src/app';

let app: ReturnType<typeof createApp>;
let baseUrl = '';
const sockets: Socket[] = [];

beforeAll(async () => {
  app = createApp({
    simSharedSecret: 'sim-secret',
    simUrl: 'http://127.0.0.1:1',
    corsOrigin: ['*'],
    orgId: 'flytbase',
    videoApiUrl: 'http://127.0.0.1:1',
    videoRtspInternal: 'rtsp://localhost:8554',
    videoWhepPublicUrl: 'http://localhost:8889',
    videoSampleFiles: [],
  });
  await new Promise<void>((resolve) => app.httpServer.listen(0, resolve));
  const address = app.httpServer.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(() => {
  for (const socket of sockets) socket.close();
  app.io.close();
  app.httpServer.close();
});

function waitForState(socket: Socket, predicate: (state: IncidentState) => boolean): Promise<IncidentState> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(INCIDENT_SOCKET_EVENTS.STATE, onState);
      reject(new Error('timed out waiting for incident state'));
    }, 2000);
    const onState = (state: IncidentState) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off(INCIDENT_SOCKET_EVENTS.STATE, onState);
      resolve(state);
    };
    socket.on(INCIDENT_SOCKET_EVENTS.STATE, onState);
  });
}

function connectIncident(token: string, sessionId: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${baseUrl}${INCIDENT_CONFIG.namespace}`, {
      auth: { token, sessionId },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

describe('incidents api', () => {
  it('creates an incident with a token, owner participant and start events', async () => {
    const res = await request(app.app).post('/api/incidents').send({
      name: 'Warehouse fire',
      ownerName: 'Owner One',
      sessionId: 'owner-session-1',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toHaveLength(22);
    expect(res.body.joinPath).toBe(`/incident/${res.body.token}`);
    expect(res.body.participant.role).toBe('owner');
    expect(res.body.participant.status).toBe('joined');
    expect(res.body.state.participants).toHaveLength(1);

    const events = app.incidents.eventsForToken(res.body.token) ?? [];
    expect(events.map((event) => event.type)).toEqual(['incident_started', 'participant_joined']);
    expect(events.map((event) => event.seq)).toEqual([1, 2]);
  });

  it('joins idempotently by session and scopes tokens to one incident', async () => {
    const created = await request(app.app).post('/api/incidents').send({
      name: 'Park search',
      ownerName: 'Owner Two',
      sessionId: 'owner-session-2',
    });
    const token = created.body.token;

    const first = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field One',
      sessionId: 'field-session-1',
    });
    const second = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field One',
      sessionId: 'field-session-1',
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.participant.id).toBe(first.body.participant.id);
    expect(second.body.state.participants).toHaveLength(2);

    const events = app.incidents.eventsForToken(token) ?? [];
    expect(events.filter((event) => event.type === 'participant_joined')).toHaveLength(2);

    const wrong = await request(app.app).get('/api/incidents/not-a-real-token');
    expect(wrong.status).toBe(404);
    expect(wrong.body).toEqual({ error: 'incident not found' });
  });

  it('updates participant presence live over the incident socket', async () => {
    const created = await request(app.app).post('/api/incidents').send({
      name: 'Bridge collapse',
      ownerName: 'Owner Three',
      sessionId: 'owner-session-3',
    });
    const token = created.body.token;
    const ownerSocket = await connectIncident(token, 'owner-session-3');

    const joined = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field Two',
      sessionId: 'field-session-2',
    });
    const participantId = joined.body.participant.id;

    const connected = waitForState(ownerSocket, (state) =>
      state.participants.some((participant) => participant.id === participantId && participant.status === 'connected'),
    );
    const participantSocket = await connectIncident(token, 'field-session-2');
    await connected;

    const disconnected = waitForState(ownerSocket, (state) =>
      state.participants.some((participant) => participant.id === participantId && participant.status === 'disconnected'),
    );
    participantSocket.close();
    await disconnected;

    const events = app.incidents.eventsForToken(token) ?? [];
    expect(events.some((event) => event.type === 'participant_connected')).toBe(true);
    expect(events.some((event) => event.type === 'participant_disconnected')).toBe(true);

    const left = await request(app.app).post(`/api/incidents/${token}/leave`).send({ sessionId: 'owner-session-3' });
    expect(left.status).toBe(200);
    expect((app.incidents.eventsForToken(token) ?? []).some((event) => event.type === 'participant_left')).toBe(true);
    ownerSocket.close();
  });

  it('rejects unknown tokens and missing names without leaking incident data', async () => {
    const unknown = await request(app.app).post('/api/incidents/unknown/join').send({ name: 'Nobody' });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: 'incident not found' });

    const created = await request(app.app).post('/api/incidents').send({
      name: 'Name check',
      ownerName: 'Owner Four',
      sessionId: 'owner-session-4',
    });
    const bad = await request(app.app).post(`/api/incidents/${created.body.token}/join`).send({
      name: '   ',
      sessionId: 'new-session',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('required');
  });
});
