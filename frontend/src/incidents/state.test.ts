import { describe, expect, it } from 'vitest';
import type { ChatMessage, IncidentEvent, IncidentMarker, IncidentState } from '@cockpit/protocol';
import {
  acceptIncidentState,
  applyIncidentEvent,
  applyMarkerResult,
  applyMessageResult,
  formatElapsed,
  upsertMarkers,
  upsertMessages,
} from './state';

const baseState: IncidentState = {
  incident: { id: 'inc-1', name: 'Warehouse fire', status: 'active', createdAt: 1_000 },
  participants: [
    {
      id: 'owner-1',
      incidentId: 'inc-1',
      name: 'Owner',
      role: 'owner',
      status: 'connected',
      joinedAt: 1_000,
      lastSeenAt: 1_000,
    },
  ],
  location: null,
  markers: [],
  messages: [],
  lastSeq: 3,
  serverTime: 1_500,
};

function marker(partial: Partial<IncidentMarker> & Pick<IncidentMarker, 'id'>): IncidentMarker {
  return {
    incidentId: 'inc-1',
    kind: 'point',
    markerType: 'poi',
    label: 'Marker',
    position: { lat: 1, lng: 2 },
    polygon: null,
    context: { position: { lat: 1, lng: 2 }, droneId: null },
    status: 'current',
    version: 1,
    createdBy: 'owner-1',
    createdByName: 'Owner',
    createdAt: 2_000,
    ...partial,
  };
}

function message(partial: Partial<ChatMessage> & Pick<ChatMessage, 'id'>): ChatMessage {
  return {
    incidentId: 'inc-1',
    fromParticipantId: 'owner-1',
    fromName: 'Owner',
    toParticipantId: null,
    body: 'Hello',
    context: { position: null, droneId: null },
    sentAt: 2_000,
    deliveredAt: null,
    ...partial,
  };
}

function event(partial: Partial<IncidentEvent> & Pick<IncidentEvent, 'seq' | 'type'>): IncidentEvent {
  return {
    id: `event-${partial.seq}`,
    incidentId: 'inc-1',
    actor: { sessionId: 'session-1', participantId: 'owner-1' },
    timestamp: 2_000,
    payload: {},
    ...partial,
  };
}

describe('applyIncidentEvent', () => {
  it('ignores duplicate and older events without changing the snapshot', () => {
    const locationEvent = event({
      seq: 4,
      type: 'incident_location_updated',
      payload: { location: { lat: 51.5, lng: -0.12, updatedAt: 2_000, updatedBy: 'owner-1' } },
    });
    const applied = applyIncidentEvent(baseState, locationEvent);

    expect(applied).not.toBe(baseState);
    expect(applied.lastSeq).toBe(4);
    expect(applyIncidentEvent(applied, locationEvent)).toBe(applied);
    expect(applyIncidentEvent(applied, event({ seq: 3, type: 'participant_left' }))).toBe(applied);
  });

  it('adds joined participants and updates their presence', () => {
    const joined = applyIncidentEvent(
      baseState,
      event({
        seq: 4,
        type: 'participant_joined',
        payload: { participantId: 'field-1', name: 'Field', role: 'participant' },
      }),
    );
    expect(joined.participants.map((participant) => participant.id)).toEqual(['owner-1', 'field-1']);
    expect(joined.participants[1].status).toBe('joined');

    const connected = applyIncidentEvent(
      joined,
      event({ seq: 5, type: 'participant_connected', payload: { participantId: 'field-1' } }),
    );
    expect(connected.participants[1].status).toBe('connected');
    expect(applyIncidentEvent(connected, event({ seq: 5, type: 'participant_connected' }))).toBe(connected);
  });

  it('moves the incident pin to the latest location', () => {
    const first = applyIncidentEvent(
      baseState,
      event({
        seq: 4,
        type: 'incident_location_updated',
        payload: { location: { lat: 51.5, lng: -0.12, updatedAt: 2_000, updatedBy: 'owner-1' } },
      }),
    );
    const second = applyIncidentEvent(
      first,
      event({
        seq: 5,
        type: 'incident_location_updated',
        timestamp: 3_000,
        payload: { location: { lat: 48.85, lng: 2.35, updatedAt: 3_000, updatedBy: 'owner-1' } },
      }),
    );
    expect(second.location).toMatchObject({ lat: 48.85, lng: 2.35 });
    expect(second.lastSeq).toBe(5);
    expect(second.serverTime).toBe(3_000);
  });

  it('never regresses to an older snapshot', () => {
    const newer = { ...baseState, lastSeq: 9, serverTime: 5_000 };
    expect(acceptIncidentState(newer, baseState)).toBe(newer);
    expect(acceptIncidentState(baseState, newer)).toBe(newer);
  });

  it('formats elapsed time as mm:ss and h:mm:ss', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65_000)).toBe('01:05');
    expect(formatElapsed(3_725_000)).toBe('1:02:05');
  });

  it('adds a marker once and ignores duplicate deliveries', () => {
    const first = applyIncidentEvent(
      baseState,
      event({ seq: 4, type: 'marker_upserted', payload: { marker: marker({ id: 'm-1' }), supersedes: [] } }),
    );
    expect(first.markers).toHaveLength(1);

    const duplicate = applyIncidentEvent(
      first,
      event({ seq: 4, type: 'marker_upserted', payload: { marker: marker({ id: 'm-1' }), supersedes: [] } }),
    );
    expect(duplicate).toBe(first);

    const retry = applyMarkerResult(first, marker({ id: 'm-1' }), []);
    expect(retry.markers).toHaveLength(1);
  });

  it('supersedes the old area and shows only the new one as current', () => {
    const oldArea = marker({ id: 'area-1', kind: 'area', markerType: null, position: null, polygon: [] });
    const created = applyIncidentEvent(
      baseState,
      event({ seq: 4, type: 'marker_upserted', payload: { marker: oldArea, supersedes: [] } }),
    );
    const newArea = marker({ id: 'area-2', kind: 'area', markerType: null, position: null, polygon: [], version: 2 });
    const replaced = applyIncidentEvent(
      created,
      event({ seq: 5, type: 'marker_upserted', payload: { marker: newArea, supersedes: ['area-1'] } }),
    );

    expect(replaced.markers.find((item) => item.id === 'area-1')?.status).toBe('superseded');
    expect(replaced.markers.filter((item) => item.status === 'current').map((item) => item.id)).toEqual(['area-2']);

    const appliedTwice = upsertMarkers(
      upsertMarkers(replaced.markers, newArea, ['area-1']),
      newArea,
      ['area-1'],
    );
    expect(appliedTwice).toHaveLength(2);
  });

  it('adds a chat message once and keeps client id deduplication', () => {
    const direct = message({ id: 'msg-1', toParticipantId: 'field-1', body: 'Move closer' });
    const first = applyIncidentEvent(
      baseState,
      event({ seq: 4, type: 'chat_message', payload: { message: direct } }),
    );
    expect(first.messages).toHaveLength(1);

    const duplicate = applyIncidentEvent(
      first,
      event({ seq: 4, type: 'chat_message', payload: { message: direct } }),
    );
    expect(duplicate).toBe(first);

    const retry = applyMessageResult(first, message({ id: 'msg-1', toParticipantId: 'field-1' }));
    expect(retry.messages).toHaveLength(1);

    const delivered = applyMessageResult(first, { ...direct, deliveredAt: 5_000 });
    expect(delivered.messages[0].deliveredAt).toBe(5_000);
    expect(upsertMessages([direct], direct)).toHaveLength(1);
  });
});
