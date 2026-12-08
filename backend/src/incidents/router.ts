import { Router, type Response } from 'express';
import type { CreateIncidentRequest, IncidentEvent, JoinIncidentRequest } from '@cockpit/protocol';
import { isBugOn } from '../bugs.js';
import {
  IncidentEndedError,
  IncidentForbiddenError,
  IncidentNotFoundError,
  IncidentValidationError,
  type IncidentStore,
  type MarkerInput,
  type MessageInput,
} from './store.js';

export interface IncidentBroadcaster {
  broadcast(incidentId: string, events?: IncidentEvent[]): void;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof IncidentNotFoundError) return void res.status(404).json({ error: 'incident not found' });
  if (error instanceof IncidentEndedError) return void res.status(410).json({ error: 'incident has ended' });
  if (error instanceof IncidentForbiddenError) return void res.status(403).json({ error: error.message });
  if (error instanceof IncidentValidationError) return void res.status(400).json({ error: error.message });
  console.error('[backend] incident request failed', error);
  res.status(500).json({ error: 'could not complete the request' });
}

function sessionIdFrom(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function incidentRouter(store: IncidentStore, broadcaster: IncidentBroadcaster): Router {
  const r = Router();

  r.post('/', (req, res) => {
    try {
      const body = (req.body ?? {}) as CreateIncidentRequest;
      const result = store.createIncident({
        name: body.name,
        ownerName: body.ownerName,
        sessionId: body.sessionId,
      });
      broadcaster.broadcast(result.incident.id, result.events);
      res.status(201).json({
        incident: result.incident,
        participant: result.participant,
        token: result.token,
        joinPath: `/incident/${result.token}`,
        state: result.state,
      });
    } catch (error) {
      fail(res, error);
    }
  });

  r.post('/:token/join', (req, res) => {
    try {
      const body = (req.body ?? {}) as JoinIncidentRequest;
      const result = store.joinIncident({
        token: req.params.token,
        name: body.name,
        sessionId: body.sessionId,
      }, { allowDuplicateSession: isBugOn('double_join') });
      broadcaster.broadcast(result.incident.id, result.events);
      res.json({
        incident: result.incident,
        participant: result.participant,
        state: result.state,
      });
    } catch (error) {
      fail(res, error);
    }
  });

  r.post('/:token/leave', (req, res) => {
    try {
      const sessionId = sessionIdFrom((req.body as { sessionId?: unknown } | undefined)?.sessionId);
      if (!sessionId) return void res.status(400).json({ error: 'sessionId is required' });
      const result = store.leaveIncident(req.params.token, sessionId);
      if (result.changed) broadcaster.broadcast(result.incidentId, result.event ? [result.event] : []);
      res.json({ ok: true });
    } catch (error) {
      fail(res, error);
    }
  });

  r.post('/:token/location', (req, res) => {
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown; lat?: unknown; lng?: unknown };
      const sessionId = sessionIdFrom(body.sessionId);
      if (!sessionId) return void res.status(400).json({ error: 'sessionId is required' });
      const result = store.setLocation(req.params.token, sessionId, { lat: body.lat, lng: body.lng });
      broadcaster.broadcast(result.incidentId, [result.event]);
      res.json({ location: result.location });
    } catch (error) {
      fail(res, error);
    }
  });

  r.post('/:token/markers', (req, res) => {
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown } & Record<string, unknown>;
      const sessionId = sessionIdFrom(body.sessionId);
      if (!sessionId) return void res.status(400).json({ error: 'sessionId is required' });
      const result = store.createMarker(req.params.token, sessionId, body as unknown as MarkerInput);
      if (result.event) broadcaster.broadcast(result.incidentId, [result.event]);
      res.status(result.created ? 201 : 200).json({ marker: result.marker, supersedes: result.supersedes });
    } catch (error) {
      fail(res, error);
    }
  });

  r.post('/:token/messages', (req, res) => {
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown } & Record<string, unknown>;
      const sessionId = sessionIdFrom(body.sessionId);
      if (!sessionId) return void res.status(400).json({ error: 'sessionId is required' });
      const result = store.createMessage(req.params.token, sessionId, body as unknown as MessageInput);
      if (result.event) broadcaster.broadcast(result.incidentId, [result.event]);
      res.status(result.created ? 201 : 200).json({ message: result.message });
    } catch (error) {
      fail(res, error);
    }
  });

  r.get('/:token', (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    const participantId = sessionId ? store.participantIdForToken(req.params.token, sessionId) : null;
    const state = store.stateForToken(req.params.token, participantId);
    if (!state) return void res.status(404).json({ error: 'incident not found' });
    res.json(state);
  });

  return r;
}
