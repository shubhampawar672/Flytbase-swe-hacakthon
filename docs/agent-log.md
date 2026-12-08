# Agent Log

## 2026-12-08 — Slice 1: start incident, join link, participant list

Prompt summary: read the requirements, assignment brief and architecture; write
`docs/architecture.md`; implement only Slice 1 (start incident, name-only join,
live participant list, Leave, invalid-token screen, append-only event log
foundation). Do not build map/drone/markers/chat/end/review/bug flags.

Decisions:
- Kept the feature inside the existing frontend/backend services; no new service,
  database, auth or dependency.
- Start page is `/`; cockpit stays at `/cockpit`; incident links are `/incident/:token`.
- Incident token is 16 random bytes (128 bits) base64url. Tokens are scoped to one
  incident and unknown tokens return 404 "incident not found".
- REST create/join/leave/state make idempotency explicit; `/incidents` socket only
  carries live participant state. Same `(incidentId, sessionId)` always maps to one
  participant. Sessions are stored per incident in `sessionStorage` per browser tab,
  so refresh keeps the same participant while a second tab can join as a different one.
- Socket disconnect marks `disconnected`; explicit Leave calls the API and marks
  `left`. A per-session socket count avoids disconnect noise when duplicate sockets
  share a session.
- Event log is in-memory and append-only. Slice 1 writes `incident_started`,
  `participant_joined`, `participant_connected`, `participant_disconnected`, and
  `participant_left`. No review UI yet.
- Incident constants (token bytes, name limits, storage prefixes, socket retry
  delays) live in `INCIDENT_CONFIG` in the shared protocol package.

Problems:
- Requested docs were initially missing; after the user added them, the architecture
  was revised against `docs/requirements.md` and `docs/assignment-brief.md`.
- Local `node_modules` was absent, so `npm install` was run (existing dependencies
  only; no new packages). Local Node is 18, while Cesium warns it wants Node 22;
  typecheck/tests still passed.
- `Start-Process` for the dev servers timed out in the shell, but both servers were
  running. Verification was done against them, then the listener processes were
  terminated.

Verification:
- `npm run typecheck` passed for protocol, backend, simulator and frontend.
- `npm test` passed: backend 13 tests, simulator 13, frontend 12, protocol 2.
- Live backend/socket check: created an incident, joined a second participant,
  confirmed two participants with live `connected`, closed the second socket and
  observed `disconnected`, rejoined with the same session and confirmed one owner row
  (no duplicate), and confirmed a wrong token returned 404.
- Vite served `/incident/<token>` with status 200 and the app root.
