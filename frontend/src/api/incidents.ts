import {
  type CreateIncidentRequest,
  type CreateIncidentResponse,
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

export function getIncident(token: string): Promise<IncidentState> {
  return apiFetch<IncidentState>(`/api/incidents/${encodeURIComponent(token)}`);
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
