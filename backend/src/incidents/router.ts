import { Router, type Response } from 'express';
import type { CreateIncidentRequest, JoinIncidentRequest } from '@cockpit/protocol';
import {
  IncidentEndedError,
  IncidentNotFoundError,
  IncidentValidationError,
  type IncidentStore,
} from './store.js';

export interface IncidentBroadcaster {
  broadcast(incidentId: string): void;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof IncidentNotFoundError) return void res.status(404).json({ error: 'incident not found' });
  if (error instanceof IncidentEndedError) return void res.status(410).json({ error: 'incident has ended' });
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
      broadcaster.broadcast(result.incident.id);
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
      });
      broadcaster.broadcast(result.incident.id);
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
      if (result.changed) broadcaster.broadcast(result.incidentId);
      res.json({ ok: true });
    } catch (error) {
      fail(res, error);
    }
  });

  r.get('/:token', (req, res) => {
    const state = store.stateForToken(req.params.token);
    if (!state) return void res.status(404).json({ error: 'incident not found' });
    res.json(state);
  });

  return r;
}
