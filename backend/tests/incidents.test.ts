import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { IncidentEvent } from '@cockpit/protocol';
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

function waitForEvent(socket: Socket, predicate: (event: IncidentEvent) => boolean): Promise<IncidentEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
      reject(new Error('timed out waiting for incident event'));
    }, 2000);
    const onEvent = (event: IncidentEvent) => {
      if (!predicate(event)) return;
      clearTimeout(timer);
      socket.off(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
      resolve(event);
    };
    socket.on(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
  });
}

function connectIncident(
  token: string,
  sessionId: string,
  afterSeq = 0,
  onEvent?: (event: IncidentEvent) => void,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${baseUrl}${INCIDENT_CONFIG.namespace}`, {
      auth: { token, sessionId, afterSeq },
      transports: ['websocket'],
      reconnection: false,
      autoConnect: false,
    });
    sockets.push(socket);
    if (onEvent) socket.on(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
    socket.connect();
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
    expect(res.body.state.location).toBeNull();
    expect(res.body.state.lastSeq).toBe(2);
    expect(typeof res.body.state.serverTime).toBe('number');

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
    expect(second.body.state.lastSeq).toBe(first.body.state.lastSeq);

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
    const ownerSocket = await connectIncident(token, 'owner-session-3', created.body.state.lastSeq);

    const joined = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field Two',
      sessionId: 'field-session-2',
    });
    const participantId = joined.body.participant.id;

    const connected = waitForEvent(
      ownerSocket,
      (event) => event.type === 'participant_connected' && event.payload.participantId === participantId,
    );
    const participantSocket = await connectIncident(token, 'field-session-2', joined.body.state.lastSeq);
    await connected;

    const disconnected = waitForEvent(
      ownerSocket,
      (event) => event.type === 'participant_disconnected' && event.payload.participantId === participantId,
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

  it('lets every tab see the owner move the incident location live', async () => {
    const created = await request(app.app).post('/api/incidents').send({
      name: 'Location check',
      ownerName: 'Owner Five',
      sessionId: 'owner-session-5',
    });
    const token = created.body.token;
    const ownerSocket = await connectIncident(token, 'owner-session-5', created.body.state.lastSeq);

    const joined = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field Three',
      sessionId: 'field-session-3',
    });
    const participantSocket = await connectIncident(token, 'field-session-3', joined.body.state.lastSeq);

    const forbidden = await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'field-session-3',
      lat: 12.3,
      lng: 45.6,
    });
    expect(forbidden.status).toBe(403);

    const liveLocationPromise = waitForEvent(
      participantSocket,
      (event) => event.type === 'incident_location_updated' && event.payload.location !== undefined,
    );
    const first = await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'owner-session-5',
      lat: 51.5074,
      lng: -0.1278,
    });
    expect(first.status).toBe(200);
    expect(first.body.location).toMatchObject({ lat: 51.5074, lng: -0.1278 });
    expect(typeof first.body.location.updatedAt).toBe('number');

    const liveLocation = await liveLocationPromise;
    const payloadLocation = liveLocation.payload.location as { lat: number; lng: number };
    expect(payloadLocation.lat).toBe(51.5074);

    const secondEventPromise = waitForEvent(
      participantSocket,
      (event) => event.type === 'incident_location_updated' && event.seq > liveLocation.seq,
    );
    const second = await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'owner-session-5',
      lat: 48.8566,
      lng: 2.3522,
    });
    expect(second.status).toBe(200);
    const secondEvent = await secondEventPromise;
    expect((secondEvent.payload.location as { lng: number }).lng).toBe(2.3522);

    const state = await request(app.app).get(`/api/incidents/${token}`);
    expect(state.body.location.lng).toBe(2.3522);
    expect(state.body.lastSeq).toBe(secondEvent.seq);

    const invalid = await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'owner-session-5',
      lat: 200,
      lng: 2.3522,
    });
    expect(invalid.status).toBe(400);

    ownerSocket.close();
    participantSocket.close();
  });

  it('replays only missed events after a reconnect, in order and without duplicates', async () => {
    const created = await request(app.app).post('/api/incidents').send({
      name: 'Reconnect check',
      ownerName: 'Owner Six',
      sessionId: 'owner-session-6',
    });
    const token = created.body.token;
    const ownerSocket = await connectIncident(token, 'owner-session-6', created.body.state.lastSeq);

    const joined = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'Field Four',
      sessionId: 'field-session-4',
    });
    const participantId = joined.body.participant.id;

    let resolveConnected: (event: IncidentEvent) => void = () => undefined;
    const connectedPromise = new Promise<IncidentEvent>((resolve) => {
      resolveConnected = resolve;
    });
    const participantSocket = await connectIncident(token, 'field-session-4', joined.body.state.lastSeq, (event) => {
      if (event.type === 'participant_connected' && event.payload.participantId === participantId) {
        resolveConnected(event);
      }
    });
    const connectedEvent = await connectedPromise;
    const offline = waitForEvent(
      ownerSocket,
      (event) => event.type === 'participant_disconnected' && event.payload.participantId === participantId,
    );
    participantSocket.close();
    await offline;

    await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'owner-session-6',
      lat: 10.1,
      lng: 20.2,
    });
    await request(app.app).post(`/api/incidents/${token}/location`).send({
      sessionId: 'owner-session-6',
      lat: 30.3,
      lng: 40.4,
    });

    const replayed: IncidentEvent[] = [];
    const done = new Promise<void>((resolve) => {
      void connectIncident(token, 'field-session-4', connectedEvent.seq, (event) => {
        replayed.push(event);
        if (event.type === 'participant_connected' && event.payload.participantId === participantId) resolve();
      });
    });
    await done;

    const seqs = replayed.map((event) => event.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(seqs[0]).toBe(connectedEvent.seq + 1);

    const locations = replayed.filter((event) => event.type === 'incident_location_updated');
    expect(locations).toHaveLength(2);
    expect((locations[1].payload.location as { lat: number; lng: number })).toMatchObject({ lat: 30.3, lng: 40.4 });
    expect(replayed.some((event) => event.type === 'participant_disconnected')).toBe(true);
    expect(replayed[replayed.length - 1].type).toBe('participant_connected');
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
