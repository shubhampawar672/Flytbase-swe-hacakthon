// The ONLY app-specific file. If the product changes, edit here.
export const BASE = process.env.APP_URL ?? 'http://localhost:4010';
export const API = process.env.API_URL ?? 'http://localhost:4000/api';
// Page that shows the "Start an incident" form.
export const START_PATH = process.env.START_PATH ?? '/';

// Freshness limits (ms). Replace with the real values from protocol/src/freshness.ts.
export const LIMITS = {
  leaveLiveMs: Number(process.env.LEAVE_LIVE_MS ?? 15_000), // must stop saying "live" within this
  staleWithinMs: Number(process.env.STALE_WITHIN_MS ?? 60_000), // must reach "stale" within this
  recoverMs: Number(process.env.RECOVER_MS ?? 30_000), // must be "live" again within this after the fault clears
};

export const T = {
  socketStatus: 'socket-status',
  videoState: 'video-state',
  incidentStartForm: 'incident-start-form',
  incidentNameInput: 'incident-name-input',
  ownerNameInput: 'owner-name-input',
  startIncidentButton: 'start-incident-button',
  incidentJoinForm: 'incident-join-form',
  joinNameInput: 'join-name-input',
  joinButton: 'join-button',
  incidentTitle: 'incident-title',
  shareLink: 'incident-share-link',
  participantList: 'participant-list',
  leaveIncidentButton: 'leave-incident-button',
  incidentNotFound: 'incident-not-found',
  incidentConnection: 'incident-connection',
  incidentView: 'incident-view',
  incidentStatus: 'incident-status',
  incidentElapsed: 'incident-elapsed',
  incidentPin: 'incident-pin',
  dronePanel: 'drone-panel',
  droneList: 'drone-list',
} as const;

export const droneRow = (id: string) => `drone-${id}`;
export const freshnessId = (id: string, item: 'position' | 'telemetry' | 'video') => `freshness-${id}-${item}`;
// Drone rows look like "drone-drone-1", so this prefix does not match drone-list, drone-panel, etc.
export const DRONE_ROW_SELECTOR = '[data-testid^="drone-drone-"]';
