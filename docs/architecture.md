# Live Incident Response — Architecture

Source of truth: `docs/requirements.md` and `docs/assignment-brief.md`. This plan keeps the
starter-kit constraints: in-memory state, no database, no accounts, no new service, nothing
persists across restarts.

## Assumptions
- Access ends for live/mutation use when the incident ends (FR-1.5, 8.4). The same unguessable
  token may open the closed record read-only, because FR-5.2/FR-5.3 require post-incident review.
- Participant position means browser geolocation when allowed. If unavailable, position is
  `Unavailable`; it is never faked.
- Drones come from the existing simulator through its control API/socket interface (FR-3.1).
- One backend process owns all incident state. Horizontal scaling is out of scope.

## a. Starter kit today
- Services/ports: `frontend` React/Vite/Cesium/Zustand (:4010 dev container, :5173 node dev);
  `backend` Express + socket.io (:4000, also serves the control panel); `simulator` Node drone/dock
  state machines; `video` MediaMTX + ffmpeg (:8889 WHEP, :8554 RTSP, :8189 WebRTC); shared
  `protocol` TypeScript package.
- Main socket: browser connects with `auth{'org-id':'flytbase'}`, emits `Subscribe`/`Unsubscribe`
  `{topic}`; server emits on event name equal to the topic and replays retained last values.
  Simulator publishes into backend on `/sim` (`publish`).
- Topics: `devices` (retained `DeviceInfo[]`) plus
  `flytbase/{deviceId}/telemetry/{heartbeat|global_position|attitude|battery|flight_status|alerts|video|dock}`.
- Retain/reconnect: telemetry is retained except `alerts`; client ref-counts subscriptions and
  manually reconnects after server kicks/rejected handshakes (`frontend/src/socket/socket-client.ts`).
- Control API: `/api/health`, `/api/devices`, `/api/control/{state,sim,command,drones,video,fault}`.
  Faults: socket-kick/refuse/delay/drop, sim-offline, video-freeze/stutter/degrade/flicker.

## b. Where to build
Build inside the existing cockpit app and backend as a new Incident module; do not add a deployable.
- Reuses socket plumbing, protocol types, Vite/Cesium shell, simulator/video feed, Docker/watch flow.
- Adds routes/pages beside the cockpit; backend gets an `/api/incidents` API and `/incidents` socket.
- Keeps one product and avoids auth/DB/new-service work that the brief says is out of scope.

## c. Data model
- `Incident`: `{id, token, name, status:'active'|'ended', createdAt, endedAt?, ownerSessionId}`.
- `Participant`: `{id, incidentId, name, role:'owner'|'participant', sessionId,
  status:'joined'|'connected'|'disconnected'|'left', joinedAt, lastSeenAt}`. Public DTO omits
  `sessionId`.
- `Marker/Area`: `{id, incidentId, kind:'point'|'area', geometry, label?, createdBy, createdAt,
  updatedAt, deletedAt?}`; deletion is a tombstone.
- `Message`: `{id, incidentId, fromParticipantId, toParticipantId|null, body, sentAt, context?}`;
  `null` recipient means everyone.
- `IncidentEvent`: `{id, incidentId, seq, type, actor:{sessionId, participantId}, timestamp,
  payload}`. Append-only; `seq` is monotonic per incident.

## d. Event log (one append-only, timestamped stream)
Store `events[]` per incident and rebuild snapshots with a reducer. Events are never edited.
- `incident_started` `{name, ownerParticipantId}`
- `incident_ended` `{endedAt, reason?}`
- `participant_joined` `{participantId, name, role}`
- `participant_left` `{participantId, reason}`
- `participant_connected` `{participantId}`
- `participant_disconnected` `{participantId, reason?}`
- `participant_location` `{participantId, location:{lat,lng,accuracy?,at}|null}`
- `marker_upserted` `{marker}`
- `marker_deleted` `{markerId, deletedAt}`
- `chat_message` `{message}`
- `drone_snapshot` `{deviceId, state:{status?,lat?,lng?,height?,heading?,batteryPct?}, at}`
- `drone_telemetry` `{deviceId, attribute, payload, at}`
- `freshness_changed` `{source:'telemetry'|'video'|'participant', sourceId, state, ageMs, at}`
- `sim_event` `{kind, deviceId?, detail, at}`
The same log powers live updates, late-join catch-up, reconnect gap fill and closed review.

## e. Realtime & reconnect/catch-up
- Namespace `/incidents`, room `incident:{incidentId}`. Handshake auth `{token, sessionId}`; the
  server validates token scope, binds the session to one participant and joins the room.
- Server->client: `incident.state` (current snapshot; Slice 1 participants/incident),
  `incident.event` (single appended event for future slices), `incident.error`.
- Client->server: `incident.join`/`incident.leave` and future `incident.mutation`.
- Join: REST create/join returns the participant + current state; socket then marks the participant
  connected and broadcasts state to everyone. Idempotent by `(incidentId, sessionId)`.
- Reconnect: client stores `sessionId` per token in `sessionStorage`; reconnecting reuses it.
  For slices with event streams, client sends `afterSeq`; server replays `seq > afterSeq` or sends
  a full snapshot if the gap is too old. Client ignores `seq <= lastSeq`.
- Late join gets a reduced snapshot: incident, participants, markers, messages, latest drone state,
  current freshness and recent timeline, then live events.

## f. Freshness engine
All thresholds live in one shared file, `protocol/src/freshness.ts`, imported by backend/frontend.
```ts
export const FRESHNESS = {
  telemetry:  { liveMs: 3000,  delayedMs: 10000, staleMs: 30000 },
  video:      { liveMs: 3000,  delayedMs: 10000, staleMs: 30000 },
  participant:{ liveMs: 10000, delayedMs: 30000, staleMs: 120000 },
  evalIntervalMs: 1000,
} as const;
export type FreshnessState = 'live'|'delayed'|'stale'|'disconnected'|'unavailable';
```
- Evaluator: `unavailable` if the source never existed/was removed/does not provide it;
  `disconnected` if an explicit disconnect signal exists; otherwise age=`now-lastUpdateAt`:
  `<=liveMs => live`, `<=delayedMs => delayed`, `<=staleMs => stale`, else `disconnected`.
- Drone telemetry: last update from the device's latest telemetry/heartbeat. Explicit simulator or
  device offline => `disconnected`; unknown/removed drone => `unavailable`.
- Video: last known stream/player health signal. Stream stopped/error => `disconnected`; never
  configured => `unavailable`.
- Participant presence/location: last presence/location ping. Socket gone or age past stale =>
  `disconnected`; permission denied/no location => location `unavailable` while presence stays live.
- `Stale` means the path existed but data is old. `Disconnected` means transport/session is known
  gone. Old data is always shown with its last-known value and the non-live badge.

## g. Access model
- Token: `crypto.randomBytes(16).toString('base64url')` (128-bit) generated per incident. Share link:
  `/incident/<token>`; the token resolves to exactly one incident and nothing else.
- Join: name-only. Server issues/accepts a `sessionId`; client stores it under the incident token in
  `sessionStorage`. Refresh/reconnect reuses the session and never duplicates a participant.
- Mutations and live socket access require a valid token and an active incident. Invalid/unknown
  token returns "incident not found" and leaks no incident data.
- End: owner-only in a later slice. After end, live/mutation access is rejected; closed record is
  read-only (see Assumptions).

## h. Generic telemetry rendering
- Renderer consumes the latest payload map per device and iterates keys/entries; no hardcoded field
  names. Nested objects flatten one level or render as compact JSON.
- One formatter maps value type + light key heuristics (percent, metres, epoch time) to display
  text. Unknown keys still render.
- Same component works for drones, docks and future devices. Adding a field needs only protocol
  type, simulator producer and store pass-through.

## i. Mobile-first layout (375px)
- Default: single column, no horizontal scroll, top status bar and bottom thumb actions.
- Cards: live status/map/video first, then participants, drone details, markers/chat.
- Touch targets >=44px; panels collapse; composers open as bottom sheets; map/video use clamped
  viewport height.
- Desktop >=900px expands to two columns (map/video left, participants/details/chat right).

## j. Testability
- Stable `data-testid` and accessible roles/names on all buttons, inputs, lists and list items.
- Read-only state attributes: `data-incident-status`, `data-view`, `data-participant-id`,
  `data-participant-role`, `data-participant-status`, `data-freshness`, `data-seq`,
  `data-connection`, `data-message-count`.
- Tests use role+name or test ids, never layout/CSS classes. No behavior changes for tests.
- Future test harness can also read a dev-only snapshot hook, but DOM attributes are the baseline.
- Existing fault injection (socket drop/kick/delay, video freeze) is a scenario source, not the
  oracle; assertions compare visible state with the incident/event state behind it.

## k. Simplifications
- In-memory only; restart clears incidents, events and messages.
- Name-only join; possession of the token is the capability. No accounts/roles beyond owner.
- Participant location is browser geolocation when available; otherwise unavailable.
- Sharing is text/location/marker based; no uploads or native push/SMS/email.
- Video remains the simulated clip/WHEP; no camera control or thermal.
- Single backend process; retention caps will bound events/messages/markers in later slices.

## l. Build order (6 vertical slices)
1. **Start incident, join link, participant list** — Done when: owner starts an incident and sees a
   copyable link; a second tab joins by name; both show the same participant list; refresh does not
   duplicate; wrong token shows "incident not found".
2. **Shared live state across two tabs** — Done when: join/leave/presence/status changes appear in
   the other tab without refresh.
3. **Drone panel with generic telemetry and freshness** — Done when: any telemetry fields render
   without hardcoding, and stopping data moves the badge Live->Delayed/Stale/Disconnected.
4. **Markers/areas, pointing, chat (all/one)** — Done when: markers and areas are shared, pointing
   creates a shared place, direct messages reach only sender+recipient, all-chat reaches everyone.
5. **End incident, access cutoff, read-only record** — Done when: end freezes mutations, live access
   is rejected, and the record remains readable/read-only.
6. **Late-join catch-up, review timeline, mobile polish** — Done when: late join/reconnect shows
   current state and prior timeline without duplicates, and key flows work at 375px.

## m. Bug flag mechanism (design only)
- One central module parses `BUGS=a,b` (backend) and `VITE_BUGS` (frontend); empty means all off.
- Only `isBugEnabled('flag-name')` reads flags; call sites branch on that result.
- Example flags: `duplicate_participant_on_refresh`, `stale_shown_as_live`, `missed_reconnect_events`,
  `direct_message_broadcast`, `end_incident_not_enforced`.
- Healthy baseline runs with no flags; each bug demo enables exactly one and the test system reports
  visible evidence without being told which flag is active.

## n. Risks / open questions
- Confirm whether a reviewer may reuse the incident token after end or needs a separate record token.
- In-memory event growth needs caps that still preserve a trustworthy review.
- Video freshness has no frame timestamp from WHEP; a player/backend health proxy is likely needed.
- Participant geolocation permission/accuracy on phones may be poor; fallback UX matters.
- Multi-tab identity depends on per-tab sessionStorage semantics; verify in target browsers.
- Touch map editing at 375px may need a simplified point-drop flow.
- Direct-message visibility must be enforced server-side, not only filtered in the UI.
- Client clock skew must not drive ordering; use server timestamps/seq.
