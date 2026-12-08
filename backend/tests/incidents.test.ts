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

function expectNoEvent(
  socket: Socket,
  predicate: (event: IncidentEvent) => boolean,
  ms = 350,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
      resolve();
    }, ms);
    const onEvent = (event: IncidentEvent) => {
      if (!predicate(event)) return;
      clearTimeout(timer);
      socket.off(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
      reject(new Error('unexpected event was delivered'));
    };
    socket.on(INCIDENT_SOCKET_EVENTS.EVENT, onEvent);
  });
}

async function createAndJoin(name: string) {
  const created = await request(app.app).post('/api/incidents').send({
    name,
    ownerName: 'Owner',
    sessionId: `owner-${name}`,
  });
  const token = created.body.token as string;
  const joined = await request(app.app).post(`/api/incidents/${token}/join`).send({
    name: 'B Participant',
    sessionId: `b-${name}`,
  });
  return { token, created, joined };
}

function chatMessage(event: IncidentEvent): { id: string; toParticipantId: string | null } | null {
  if (event.type !== 'chat_message') return null;
  return event.payload.message as { id: string; toParticipantId: string | null };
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

  it('creates markers idempotently by client id and supersedes areas for the author only', async () => {
    const { token, joined } = await createAndJoin('markers');
    const sessionId = 'owner-markers';

    const point = {
      sessionId,
      id: 'marker-1',
      kind: 'point',
      markerType: 'hazard',
      label: 'Gas venting',
      position: { lat: 51.5, lng: -0.12 },
      context: { droneId: 'drone-1' },
    };
    const first = await request(app.app).post(`/api/incidents/${token}/markers`).send(point);
    expect(first.status).toBe(201);
    expect(first.body.marker.id).toBe('marker-1');
    expect(first.body.marker.context).toEqual({ position: { lat: 51.5, lng: -0.12 }, droneId: 'drone-1' });

    const duplicate = await request(app.app).post(`/api/incidents/${token}/markers`).send(point);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.marker.id).toBe('marker-1');

    const markerEvents = (app.incidents.eventsForToken(token) ?? []).filter(
      (event) => event.type === 'marker_upserted',
    );
    expect(markerEvents).toHaveLength(1);

    const area = {
      sessionId,
      id: 'area-1',
      kind: 'area',
      label: 'No-go zone',
      polygon: [
        { lat: 51.5, lng: -0.12 },
        { lat: 51.51, lng: -0.12 },
        { lat: 51.51, lng: -0.11 },
      ],
    };
    const areaFirst = await request(app.app).post(`/api/incidents/${token}/markers`).send(area);
    expect(areaFirst.status).toBe(201);
    expect(areaFirst.body.marker.kind).toBe('area');
    expect(areaFirst.body.marker.context.position.lat).toBeCloseTo(51.5067, 3);
    expect(areaFirst.body.marker.context.position.lng).toBeCloseTo(-0.1167, 3);

    const replacement = await request(app.app).post(`/api/incidents/${token}/markers`).send({
      ...area,
      id: 'area-2',
      polygon: [
        { lat: 51.5, lng: -0.13 },
        { lat: 51.52, lng: -0.13 },
        { lat: 51.52, lng: -0.1 },
        { lat: 51.5, lng: -0.1 },
      ],
      supersedes: 'area-1',
    });
    expect(replacement.status).toBe(201);
    expect(replacement.body.supersedes).toEqual(['area-1']);
    expect(replacement.body.marker.version).toBe(2);

    const state = await request(app.app).get(`/api/incidents/${token}`);
    const area1 = state.body.markers.find((marker: { id: string }) => marker.id === 'area-1');
    const area2 = state.body.markers.find((marker: { id: string }) => marker.id === 'area-2');
    expect(area1.status).toBe('superseded');
    expect(area2.status).toBe('current');

    const notAuthor = await request(app.app).post(`/api/incidents/${token}/markers`).send({
      ...area,
      sessionId: 'b-markers',
      id: 'area-3',
      supersedes: 'area-2',
    });
    expect(notAuthor.status).toBe(403);

    const tooSmall = await request(app.app).post(`/api/incidents/${token}/markers`).send({
      sessionId,
      id: 'area-bad',
      kind: 'area',
      label: 'Too small',
      polygon: [
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
      ],
    });
    expect(tooSmall.status).toBe(400);
    expect(joined.status).toBe(200);
  });

  it('delivers direct messages only to the sender and recipient, never to a third socket', async () => {
    const { token, created, joined } = await createAndJoin('dm');
    const ownerSession = 'owner-dm';
    const bSession = 'b-dm';
    const cSession = 'c-dm';

    const joinedC = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'C Participant',
      sessionId: cSession,
    });

    const aSocket = await connectIncident(token, ownerSession, created.body.state.lastSeq);
    const bSocket = await connectIncident(token, bSession, joined.body.state.lastSeq);
    const cSocket = await connectIncident(token, cSession, joinedC.body.state.lastSeq);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const broadcastForB = waitForEvent(bSocket, (event) => chatMessage(event)?.id === 'msg-all');
    const broadcastForC = waitForEvent(cSocket, (event) => chatMessage(event)?.id === 'msg-all');
    const broadcast = await request(app.app).post(`/api/incidents/${token}/messages`).send({
      sessionId: ownerSession,
      id: 'msg-all',
      toParticipantId: null,
      body: 'Everyone pull back',
    });
    expect(broadcast.status).toBe(201);
    expect(broadcast.body.message.toParticipantId).toBeNull();
    expect(broadcast.body.message.deliveredAt).toEqual(expect.any(Number));
    await broadcastForB;
    await broadcastForC;

    const noDirectForC = expectNoEvent(cSocket, (event) => chatMessage(event)?.id === 'msg-dm');
    const directForB = waitForEvent(bSocket, (event) => chatMessage(event)?.id === 'msg-dm');
    const directForA = waitForEvent(aSocket, (event) => chatMessage(event)?.id === 'msg-dm');
    const direct = await request(app.app).post(`/api/incidents/${token}/messages`).send({
      sessionId: ownerSession,
      id: 'msg-dm',
      toParticipantId: joined.body.participant.id,
      body: 'Move closer',
    });
    expect(direct.status).toBe(201);
    expect(direct.body.message.toParticipantId).toBe(joined.body.participant.id);
    expect(direct.body.message.deliveredAt).toEqual(expect.any(Number));
    await directForB;
    await directForA;
    await noDirectForC;

    const bState = await request(app.app).get(
      `/api/incidents/${token}?sessionId=${encodeURIComponent(bSession)}`,
    );
    expect(bState.body.messages.map((message: { id: string }) => message.id).sort()).toEqual([
      'msg-all',
      'msg-dm',
    ]);

    const cState = await request(app.app).get(
      `/api/incidents/${token}?sessionId=${encodeURIComponent(cSession)}`,
    );
    expect(cState.body.messages.map((message: { id: string }) => message.id)).toEqual(['msg-all']);

    const anonymous = await request(app.app).get(`/api/incidents/${token}`);
    expect(anonymous.body.messages.map((message: { id: string }) => message.id)).toEqual(['msg-all']);

    aSocket.close();
    bSocket.close();
    cSocket.close();
  });

  it('marks messages sent when the recipient is offline and replays a direct message only to its recipient', async () => {
    const { token, created, joined } = await createAndJoin('replay');
    const ownerSession = 'owner-replay';
    const bSession = 'b-replay';
    const cSession = 'c-replay';
    const joinedC = await request(app.app).post(`/api/incidents/${token}/join`).send({
      name: 'C Participant',
      sessionId: cSession,
    });

    const aSocket = await connectIncident(token, ownerSession, created.body.state.lastSeq);
    const bEvents: IncidentEvent[] = [];
    const bSocket = await connectIncident(token, bSession, joined.body.state.lastSeq, (event) =>
      bEvents.push(event),
    );
    const cEvents: IncidentEvent[] = [];
    const cSocket = await connectIncident(token, cSession, joinedC.body.state.lastSeq, (event) =>
      cEvents.push(event),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    const bLast = bEvents.reduce((max, event) => Math.max(max, event.seq), joined.body.state.lastSeq);
    const cLast = cEvents.reduce((max, event) => Math.max(max, event.seq), joinedC.body.state.lastSeq);

    const bOffline = waitForEvent(
      aSocket,
      (event) =>
        event.type === 'participant_disconnected' && event.payload.participantId === joined.body.participant.id,
    );
    bSocket.close();
    await bOffline;
    const cOffline = waitForEvent(
      aSocket,
      (event) =>
        event.type === 'participant_disconnected' && event.payload.participantId === joinedC.body.participant.id,
    );
    cSocket.close();
    await cOffline;

    const offlineDm = await request(app.app).post(`/api/incidents/${token}/messages`).send({
      sessionId: ownerSession,
      id: 'msg-offline',
      toParticipantId: joined.body.participant.id,
      body: 'Read when you are back',
    });
    expect(offlineDm.body.message.deliveredAt).toBeNull();

    await request(app.app).post(`/api/incidents/${token}/messages`).send({
      sessionId: ownerSession,
      id: 'msg-late-broadcast',
      toParticipantId: null,
      body: 'Status update for all',
    });

    const bReplay: IncidentEvent[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('B reconnect timed out')), 2000);
      void connectIncident(token, bSession, bLast, (event) => {
        bReplay.push(event);
        if (event.type === 'participant_connected') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const bIds = bReplay.map((event) => chatMessage(event)?.id).filter(Boolean);
    expect(bIds).toContain('msg-offline');
    expect(bIds).toContain('msg-late-broadcast');

    const cReplay: IncidentEvent[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('C reconnect timed out')), 2000);
      void connectIncident(token, cSession, cLast, (event) => {
        cReplay.push(event);
        if (event.type === 'participant_connected') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const cIds = cReplay.map((event) => chatMessage(event)?.id).filter(Boolean);
    expect(cIds).not.toContain('msg-offline');
    expect(cIds).toContain('msg-late-broadcast');

    aSocket.close();
  });
});
