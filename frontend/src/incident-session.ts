import { INCIDENT_CONFIG } from '@cockpit/protocol';

function sessionKey(token: string): string {
  return `${INCIDENT_CONFIG.sessionStoragePrefix}${token}`;
}

function nameKey(token: string): string {
  return `${INCIDENT_CONFIG.displayNameStoragePrefix}${token}`;
}

export function newSessionId(): string {
  return crypto.randomUUID();
}

export function getSessionId(token: string): string | null {
  return sessionStorage.getItem(sessionKey(token));
}

export function setSessionId(token: string, sessionId: string): void {
  sessionStorage.setItem(sessionKey(token), sessionId);
}

export function getDisplayName(token: string): string | null {
  return sessionStorage.getItem(nameKey(token));
}

export function setDisplayName(token: string, name: string): void {
  sessionStorage.setItem(nameKey(token), name);
}

export function clearIncidentSession(token: string): void {
  sessionStorage.removeItem(sessionKey(token));
  sessionStorage.removeItem(nameKey(token));
}
