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

## 2026-12-08 - Slice 2: live incident state, pin, reconnect replay

Prompt summary: implement only Slice 2: shared live incident state across tabs,
server-derived status and elapsed time, owner-placed live incident pin, per-incident
event sequence, and reconnect catch-up without duplicates or gaps. Do not build
participant positions, drone panel, freshness, markers, chat, end-incident, review
or bug flags. Reuse existing code, add no dependencies, keep the page usable at 375px.

Decisions:
- Kept everything in the existing backend/frontend services and in-memory store; no
  database, auth, new service or dependency.
- One append-only `IncidentEvent` stream per incident carries every mutation. Live
  mutations broadcast `incident.event`; they do not broadcast a full state snapshot.
- `incident.state` is sent on initial connection (`afterSeq <= 0`) or when the client
  claims a sequence ahead of the server. This avoids per-mutation snapshots.
- Reconnect sequence is sent in the socket handshake auth as
  `{ token, sessionId, afterSeq }`. The server replays only events with
  `seq > afterSeq`, in order, before emitting the new `participant_connected` event.
- The frontend stores the latest applied sequence in `lastSeqRef`, calls
  `incidentSocket.setAfterSeq()` after every accepted event/state, and the reducer
  rejects `seq <= state.lastSeq`, so replay + live delivery is idempotent.
- Location is owner-only via `POST /api/incidents/:token/location` with
  `{ sessionId, lat, lng }`; non-owners receive 403. Coordinates are validated and
  shared through the same event stream.
- Elapsed time uses server `createdAt`/`serverTime` offset plus a shared tick constant,
  not the browser's local start time.
- Required testids added: `incident-status`, `incident-elapsed`, `incident-map`,
  `incident-pin`, `incident-pin-position`, `incident-pin-updated`. Participant rows
  keep `participant-row-${id}`. The live view also exposes `data-last-seq`.

Problems:
- Initial backend tests attached location/reconnect listeners after the triggering
  POST/reconnect, so fast events were missed. Fixed by registering waiters before the
  action and capturing reconnect `connected` events from a pre-connect collector.
- A reducer test expected the event timestamp to equal the location's `updatedAt`;
  fixed the fixture to timestamp the event at the same value.
- Chrome DevTools offline emulation paused socket delivery but did not drop the
  WebSocket, so the browser pass verified stale-while-offline and catch-up-on-restore.
  A separate socket-level check explicitly disconnected/reconnected and verified replay.

Verification:
- `npm run typecheck` passed for protocol, backend, simulator and frontend.
- `npm test` passed: backend 15 tests, simulator 13, frontend 17, protocol 2.
- `npm run build -w frontend` passed (Vite production build, including Cesium chunk).
- Live socket check: owner + field sockets; owner pin move seen by both; field
  disconnected; owner moved the pin twice while field was offline; field reconnected
  with `afterSeq=6` and replayed seq `7,8,9,10` exactly once, contiguous, final pin
  `35.6762, 139.6503` matched the REST state.
- Headless Chrome at 375×812: two live tabs, required testids present, status `active`,
  elapsed ticking, map/pin visible, no horizontal overflow. With tab B network-offline
  it stayed at seq 8 / old pin while tab A moved twice; on restore it reached seq 10 /
  `35.67620, 139.65030` and reconnected.

Files changed:
- `protocol/src/index.ts`: location/event/state types, socket `EVENT`, reconnect/elapsed/map config.
- `backend/src/incidents/store.ts`: location state, owner check, seq metadata, events on mutations.
- `backend/src/incidents/router.ts`: location route, 403 mapping, event-aware broadcaster.
- `backend/src/incidents/socket.ts`: handshake `afterSeq`, replay before connected, event broadcast.
- `backend/tests/incidents.test.ts`: live location, reconnect replay, idempotent presence tests.
- `frontend/src/incidents/state.ts`: idempotent event reducer, state acceptance, formatting helpers.
- `frontend/src/incidents/state.test.ts`: reducer, duplicate/out-of-order, formatting tests.
- `frontend/src/socket/incident-socket.ts`: `onEvent`, `setAfterSeq`, handshake and reconnect auth.
- `frontend/src/api/incidents.ts`: owner location API call.
- `frontend/src/components/cesium-viewer.ts`: extracted viewer setup/terrain helpers.
- `frontend/src/components/CesiumMap.tsx`: reuse extracted Cesium helpers.
- `frontend/src/components/IncidentMap.tsx`: incident map, owner placement, pin entity and overlay.
- `frontend/src/pages/IncidentPage.tsx`: status/elapsed header, event application, map, seq tracking.
- `frontend/src/testids.ts`: Slice 2 testids.
- `frontend/src/styles.css`: status row, incident map/pin/meta, 375px responsive rules.

## Slice 3 - Drone panel with freshness (agent)

Built the Slice 3 drone/freshness UI inside the incident page.

- Added shared freshness config/evaluator in `protocol/src/freshness.ts` (`FRESHNESS` thresholds, `FreshnessState`, `evaluateFreshness`, age formatting) and re-exported from protocol.
- Extended telemetry store to track per-drone/per-item last-update timestamps (`position` on `global_position`, `telemetry` on `battery/attitude/flight_status` only), plus socket/simulator disconnect signals. Heartbeats/alerts/other drones do not refresh item freshness.
- Added `useSocketStatusSync`, `useSimulatorHealth` (`/api/health` poll), and `useFreshnessNow` (1s tick from shared config) to drive badges/age.
- Added `DroneMapPanel` + `DronePanel` (drone list/select, state/position/telemetry/video/warnings, per-item freshness badges with `data-testid="freshness-<id>-<item>"` and `data-freshness`, visible age text). Telemetry renders generically from arrived payload fields.
- Video freshness is evidence-based: WHEP playing/currentTime progress marks video evidence; missing/disabled/no evidence is unavailable, stalled/reconnecting leaves live.
- Kept cockpit page working with the updated telemetry/video components.

Verification:
- `npm run typecheck` passed.
- `npm test` passed (backend 15, simulator 13, frontend 18, protocol 5).
- Not run here: live control-panel fault injection against running stack (`docker compose watch` / dev stack required).

Files changed:
- `protocol/src/freshness.ts`: shared freshness thresholds/types/evaluator.
- `protocol/src/index.ts`: export freshness module.
- `protocol/src/freshness.test.ts`: evaluator unit tests.
- `frontend/src/store/telemetry.store.ts`: per-drone/item freshness timestamps + connection flags.
- `frontend/src/store/telemetry.store.test.ts`: freshness timestamp tests.
- `frontend/src/hooks/useFreshnessNow.ts`: 1s freshness tick hook.
- `frontend/src/hooks/useSocketStatusSync.ts`: socket status -> store sync.
- `frontend/src/hooks/useSimulatorHealth.ts`: simulator health polling.
- `frontend/src/components/FreshnessBadge.tsx`: badge + age/testids.
- `frontend/src/components/TelemetryPanel.tsx`: generic telemetry rendering + position/telemetry freshness.
- `frontend/src/components/VideoTile.tsx`: evidence-based video freshness.
- `frontend/src/components/whep.ts`: playback evidence callback.
- `frontend/src/components/DronePanel.tsx`: drone list/detail panel.
- `frontend/src/components/DroneMapPanel.tsx`: incident drone map + subscriptions/health wiring.
- `frontend/src/components/DeviceList.tsx`: drone testid on cockpit list.
- `frontend/src/pages/IncidentPage.tsx`: mount drone map/panel in incident view.
- `frontend/src/pages/CockpitPage.tsx`: wire health/socket sync and new component props.
- `frontend/src/testids.ts`: drone/freshness test ids.
- `frontend/src/styles.css`: freshness/drone panel responsive styles.

## Slice 4 - Markers, areas, pointing and notes (agent)

Built Slice 4 only (FR-4.1–4.4); no end-incident, review timeline, or bug flags.

Decisions:
- Notes are chat messages with an optional `photoUrl` and `context{position,droneId}`, not a separate note entity. Recipient `null` = everyone.
- Reused `marker_upserted` `{marker, supersedes}` and `chat_message` `{message}` events; `marker_deleted` is unused.
- Direct messages are enforced server-side. Sockets join `incident:{id}` and
  `incident:{id}:participant:{participantId}`; direct messages emit only to sender +
  recipient rooms, replay is filtered by `canSeeEvent`, and snapshots are filtered by
  the viewer's participant id.
- All markers/messages carry client-generated ids. The store returns the existing
  object on retry; the reducer upserts by id behind the existing `seq` guard.
- Replacing an area is author-only: the old marker stays with `status:'superseded'`,
  the new one gets a new id, `version + 1`, and `supersedesId`; the event carries
  `supersedes`.
- `deliveredAt` is set at send time only when an intended recipient is currently
  connected; otherwise the UI shows "Sent".

Verification:
- `npm run typecheck` passed for protocol, backend, simulator and frontend.
- `npm test` passed: backend 18 tests, simulator 13, frontend 21, protocol 5.
- API smoke against `npm run dev` (video down because Docker was not running):
  created an incident, joined Bob and Carol, posted a point marker, an area and a
  replacement area, posted a direct message to Bob twice with the same id. Result:
  point `current`; replacement `current` and old area `superseded` (still visible to
  Carol); Bob snapshot had 3 markers and 1 message; Carol had 3 markers and 0 messages;
  retry returned the same message id (delivery reported `sent` while Bob had only
  joined over REST).
- Vite transformed `/src/main.tsx` and the new `IncidentPage`, `IncidentMap`,
  `MarkersPanel`, `ChatPanel` modules with HTTP 200.
- Not run here: three-tab browser pass (marker once, area replace, broadcast DM check
  in F12, Bob offline/online catch-up, double-click Send) because Docker/browser
  automation is unavailable in this environment. Testids for that pass are in place.

Files changed:
- `protocol/src/index.ts`: marker/chat types, state `markers`/`messages`, request/response
  DTOs, marker/chat limits.
- `backend/src/incidents/store.ts`: marker/message maps, idempotency, supersede rules,
  audience filtering, viewer-filtered state, delivery state.
- `backend/src/incidents/router.ts`: `POST /:token/markers`, `POST /:token/messages`,
  session-filtered `GET /:token`.
- `backend/src/incidents/socket.ts`: participant rooms, targeted direct emit, filtered
  replay and snapshots.
- `backend/tests/incidents.test.ts`: marker idempotency, author-only area replace,
  direct-message privacy, filtered snapshot, offline delivery, reconnect replay.
- `frontend/src/testids.ts`: marker/area/message ids and Slice 4 testids.
- `frontend/src/api/incidents.ts`: `getIncident(token, sessionId?)`, marker/message POSTs.
- `frontend/src/incidents/state.ts`: marker/message guards, upsert helpers, REST merges,
  reducer cases.
- `frontend/src/incidents/state.test.ts`: duplicate delivery, supersede, chat dedupe.
- `frontend/src/components/IncidentMap.tsx`: marker/area entities and overlays, map tools,
  area draft preview, pan requests.
- `frontend/src/components/MarkersPanel.tsx`: marker/area forms, area finish/replace,
  list with author/time/center.
- `frontend/src/components/ChatPanel.tsx`: recipient, note, photo URL, map/drone attach,
  sent/delivered state, center-on-context.
- `frontend/src/pages/IncidentPage.tsx`: tool/pan state, optimistic REST merges, panel wiring.
- `frontend/src/styles.css`: marker overlays, lists, chat, map tools, 375px rules.
