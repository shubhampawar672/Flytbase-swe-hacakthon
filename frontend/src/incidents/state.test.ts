import { describe, expect, it } from 'vitest';
import type { IncidentEvent, IncidentState } from '@cockpit/protocol';
import { acceptIncidentState, applyIncidentEvent, formatElapsed } from './state';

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
  lastSeq: 3,
  serverTime: 1_500,
};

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
});
