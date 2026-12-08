import {
  type CreateIncidentRequest,
  type CreateIncidentResponse,
  type CreateMarkerRequest,
  type CreateMarkerResponse,
  type CreateMessageRequest,
  type CreateMessageResponse,
  type IncidentState,
  type JoinIncidentRequest,
  type JoinIncidentResponse,
  type LeaveIncidentResponse,
  type SetIncidentLocationRequest,
  type SetIncidentLocationResponse,
} from '@cockpit/protocol';
import { apiFetch } from './client';

export function createIncident(body: CreateIncidentRequest): Promise<CreateIncidentResponse> {
  return apiFetch<CreateIncidentResponse>('/api/incidents', { method: 'POST', body });
}

export function getIncident(token: string, sessionId?: string): Promise<IncidentState> {
  const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
  return apiFetch<IncidentState>(`/api/incidents/${encodeURIComponent(token)}${query}`);
}

export function joinIncident(token: string, body: JoinIncidentRequest): Promise<JoinIncidentResponse> {
  return apiFetch<JoinIncidentResponse>(`/api/incidents/${encodeURIComponent(token)}/join`, {
    method: 'POST',
    body,
  });
}

export function leaveIncident(token: string, sessionId: string): Promise<LeaveIncidentResponse> {
  return apiFetch<LeaveIncidentResponse>(`/api/incidents/${encodeURIComponent(token)}/leave`, {
    method: 'POST',
    body: { sessionId },
  });
}

export function setIncidentLocation(
  token: string,
  body: SetIncidentLocationRequest,
): Promise<SetIncidentLocationResponse> {
  return apiFetch<SetIncidentLocationResponse>(`/api/incidents/${encodeURIComponent(token)}/location`, {
    method: 'POST',
    body,
  });
}

export function createMarker(token: string, body: CreateMarkerRequest): Promise<CreateMarkerResponse> {
  return apiFetch<CreateMarkerResponse>(`/api/incidents/${encodeURIComponent(token)}/markers`, {
    method: 'POST',
    body,
  });
}

export function createMessage(token: string, body: CreateMessageRequest): Promise<CreateMessageResponse> {
  return apiFetch<CreateMessageResponse>(`/api/incidents/${encodeURIComponent(token)}/messages`, {
    method: 'POST',
    body,
  });
}

export function endIncident(token: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(`/api/incidents/${encodeURIComponent(token)}/end`, {
    method: 'POST',
  });
}

export function getIncidentHistory(token: string): Promise<IncidentHistory> {
  return apiFetch<IncidentHistory>(`/api/incidents/${encodeURIComponent(token)}/history`);
}
