import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import type {
  IncidentContext,
  IncidentState,
  MapPosition,
  MarkerType,
  ParticipantView,
} from '@cockpit/protocol';
import { INCIDENT_CONFIG } from '@cockpit/protocol';
import { ApiError } from '../api/client';
import {
  createMarker,
  createMessage,
  getIncident,
  joinIncident,
  leaveIncident,
  setIncidentLocation,
} from '../api/incidents';
import { ChatPanel } from '../components/ChatPanel';
import { DroneMapPanel } from '../components/DroneMapPanel';
import { DronePanel } from '../components/DronePanel';
import { IncidentMap, type MapTool, type PanRequest } from '../components/IncidentMap';
import { MarkersPanel } from '../components/MarkersPanel';
import { ParticipantList } from '../components/ParticipantList';
import { config } from '../config';
import {
  acceptIncidentState,
  applyIncidentEvent,
  applyMarkerResult,
  applyMessageResult,
  formatElapsed,
} from '../incidents/state';
import {
  clearIncidentSession,
  getDisplayName,
  getSessionId,
  newSessionId,
  setDisplayName,
  setSessionId,
} from '../incident-session';
import { incidentSocket } from '../socket/incident-socket';
import type { SocketStatus } from '../socket/socket-client';
import { TESTIDS } from '../testids';

type PagePhase = 'loading' | 'not-found' | 'error' | 'ready';

interface PendingMarker {
  id: string;
  markerType: MarkerType;
  label: string;
}

interface PendingArea {
  id: string;
  label: string;
  supersedes: string | null;
}

const COPIED_RESET_MS = 2000;

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

/* ------------------------------------------------------------------ */
/* Read-only view for ended incidents (owner, participant or visitor)  */
/* ------------------------------------------------------------------ */

interface EndedIncidentViewProps {
  state: IncidentState;
  self: ParticipantView | null;
  serverNow: number;
  leaving: boolean;
  error: string | null;
  onLeave: () => void;
}

function EndedIncidentView({
  state,
  self,
  serverNow,
  leaving,
  error,
  onLeave,
}: EndedIncidentViewProps) {
  const isOwner = self?.role === 'owner';
  const view = isOwner ? 'ended-owner' : 'ended-history';

  return (
    <main
      className="incident-shell"
      data-view={view}
      data-testid={TESTIDS.incidentView}
      data-incident-id={state.incident.id}
      data-incident-status={state.incident.status}
    >
      <header className="incident-hero">
        <p className="incident-eyebrow">Ended incident</p>
        <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
        <p className="muted">
          {isOwner
            ? 'Incident ended. Owner controls.'
            : 'This incident has ended. Read-only record.'}
        </p>
      </header>

      <section className="incident-card" aria-labelledby="ended-participants-heading">
        <div className="incident-card-head">
          <h2 id="ended-participants-heading">Participants</h2>
        </div>
        <div className="incident-card-body">
          <span className="muted">{state.participants.length} participants</span>
          <ul>
            {state.participants.map((participant) => (
              <li key={participant.id}>
                {participant.name} ({participant.role}){' '}
                <span className="muted">
                  joined {formatElapsed(serverNow - participant.joinedAt)} ago
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="incident-card" aria-labelledby="ended-timing-heading">
        <div className="incident-card-head">
          <h2 id="ended-timing-heading">Timeline</h2>
        </div>
        <div className="incident-card-body" data-testid={TESTIDS.incidentWhatHappened}>
          <p>
            Started:{' '}
            <strong data-testid="history-started-at">
              {new Date(state.incident.createdAt).toLocaleString()}
            </strong>
          </p>
          {state.incident.endedAt ? (
            <p>
              Ended:{' '}
              <strong data-testid="history-ended-at">
                {new Date(state.incident.endedAt).toLocaleString()}
              </strong>
            </p>
          ) : null}
          <p>
            <strong data-testid="history-item-count">
              {state.itemCount ?? 0} items shared
            </strong>
          </p>
        </div>
      </section>

      {error ? (
        <p className="incident-error" role="alert">
          {error}
        </p>
      ) : null}

      {self ? (
        <footer className="incident-actions">
          <button
            className="btn btn-ghost"
            type="button"
            data-testid={TESTIDS.leaveIncidentButton}
            onClick={onLeave}
            disabled={leaving}
          >
            {leaving ? 'Leaving…' : 'Leave incident'}
          </button>
        </footer>
      ) : null}
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                               */
/* ------------------------------------------------------------------ */

export function IncidentPage() {
  const { token = '' } = useParams();
  const [phase, setPhase] = useState<PagePhase>('loading');
  const [state, setState] = useState<IncidentState | null>(null);
  const [self, setSelf] = useState<ParticipantView | null>(null);
  const [name, setName] = useState('');
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<SocketStatus>('disconnected');
  const [copied, setCopied] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [tool, setTool] = useState<MapTool>('idle');
  const [pendingMarker, setPendingMarker] = useState<PendingMarker | null>(null);
  const [pendingArea, setPendingArea] = useState<PendingArea | null>(null);
  const [draftPoints, setDraftPoints] = useState<MapPosition[]>([]);
  const [contextPosition, setContextPosition] = useState<MapPosition | null>(null);
  const [panRequest, setPanRequest] = useState<PanRequest | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const clockOffsetRef = useRef(0);
  const lastSeqRef = useRef(0);
  const savingMarkerRef = useRef(false);
  const joiningRef = useRef(false);

  function syncFromState(next: IncidentState) {
    clockOffsetRef.current = next.serverTime - Date.now();
    lastSeqRef.current = next.lastSeq;
  }

  function resetTools() {
    setTool('idle');
    setPendingMarker(null);
    setPendingArea(null);
    setDraftPoints([]);
  }

  // Elapsed-time ticker
  useEffect(() => {
    const timer = window.setInterval(
      () => setClockNow(Date.now()),
      INCIDENT_CONFIG.elapsedTickMs,
    );
    return () => window.clearInterval(timer);
  }, []);

  // Reset "Copied" label
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Load incident (and auto-rejoin stored session) whenever the token changes
  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setState(null);
    setSelf(null);
    setError(null);
    setCopied(false);
    setConnection('disconnected');
    resetTools();
    setContextPosition(null);
    setPanRequest(null);
    setPinSaving(false);
    savingMarkerRef.current = false;
    lastSeqRef.current = 0;
    incidentSocket.disconnect();

    getIncident(token, getSessionId(token) ?? undefined)
      .then(async (loaded) => {
        if (cancelled) return;
        setState(loaded);
        syncFromState(loaded);
        setPhase('ready');

        const storedSession = getSessionId(token);
        const storedName = getDisplayName(token);
        if (!storedSession || !storedName) return;
        setName(storedName);

        try {
          const result = await joinIncident(token, {
            name: storedName,
            sessionId: storedSession,
          });
          if (cancelled) return;
          setState(result.state);
          syncFromState(result.state);
          setSelf(result.participant);
        } catch (caught) {
          if (cancelled) return;
          if (caught instanceof ApiError && caught.status === 404) {
            setPhase('not-found');
          } else {
            setError(messageFor(caught));
          }
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.status === 404) {
          setPhase('not-found');
        } else {
          setError(messageFor(caught));
          setPhase('error');
        }
      });

    return () => {
      cancelled = true;
      incidentSocket.disconnect();
    };
  }, [token]);

  // Live socket while joined
  useEffect(() => {
    if (!self) {
      incidentSocket.disconnect();
      setConnection('disconnected');
      return;
    }
    const sessionId = getSessionId(token);
    if (!sessionId) return;

    const offState = incidentSocket.onState((incoming) => {
      setState((current) => {
        const next = acceptIncidentState(current, incoming);
        lastSeqRef.current = next.lastSeq;
        incidentSocket.setAfterSeq(next.lastSeq);
        if (next !== current) {
          clockOffsetRef.current = next.serverTime - Date.now();
        }
        return next;
      });
    });

    const offEvent = incidentSocket.onEvent((event) => {
      setState((current) => {
        if (!current) return current;
        const next = applyIncidentEvent(current, event);
        if (next === current) return current;
        lastSeqRef.current = next.lastSeq;
        clockOffsetRef.current = next.serverTime - Date.now();
        incidentSocket.setAfterSeq(next.lastSeq);
        return next;
      });
    });

    const offStatus = incidentSocket.onStatus(setConnection);

    incidentSocket.setAfterSeq(lastSeqRef.current);
    incidentSocket.connect(config.apiUrl, token, sessionId, lastSeqRef.current);

    return () => {
      offState();
      offEvent();
      offStatus();
      incidentSocket.disconnect();
    };
  }, [self?.id, token]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = name.trim();
    if (joiningRef.current || joining || !token) return;

    if (!trimmed) {
      setError('Please enter your name');
      return;
    }

    joiningRef.current = true;
    setJoining(true);
    setError(null);

    const sessionId = getSessionId(token) ?? newSessionId();

    try {
      const result = await joinIncident(token, {
        name: trimmed,
        sessionId,
      });
      setSessionId(token, sessionId);
      setDisplayName(token, trimmed);
      setState(result.state);
      syncFromState(result.state);
      setSelf(result.participant);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) {
        setPhase('not-found');
      } else {
        setError(messageFor(caught));
      }
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
  }

  async function placePin(lat: number, lng: number) {
    const sessionId = getSessionId(token);
    if (!sessionId || pinSaving) return;
    setPinSaving(true);
    setError(null);

    try {
      await setIncidentLocation(token, { sessionId, lat, lng });
      setTool('idle');
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPinSaving(false);
    }
  }

  function armPin() {
    setTool('pin');
  }

  function armMarker(input: { markerType: MarkerType; label: string }) {
    setPendingMarker({
      id: crypto.randomUUID(),
      markerType: input.markerType,
      label: input.label,
    });
    setTool('marker');
  }

  function armArea(input: { label: string; supersedes: string | null }) {
    setPendingArea({
      id: crypto.randomUUID(),
      label: input.label,
      supersedes: input.supersedes,
    });
    setDraftPoints([]);
    setTool('area');
  }

  function cancelTool() {
    resetTools();
  }

  function centerOn(lat: number, lng: number) {
    setPanRequest((previous) => ({
      seq: (previous?.seq ?? 0) + 1,
      lat,
      lng,
    }));
  }

  async function placeMarker(pending: PendingMarker, position: MapPosition) {
    if (savingMarkerRef.current) return;
    const sessionId = getSessionId(token);
    if (!sessionId) return;
    savingMarkerRef.current = true;
    setError(null);

    try {
      const response = await createMarker(token, {
        sessionId,
        id: pending.id,
        kind: 'point',
        markerType: pending.markerType,
        label: pending.label,
        position,
        context: { droneId: null },
        supersedes: null,
      });

      setState((current) =>
        current
          ? applyMarkerResult(current, response.marker, response.supersedes)
          : current,
      );
      setPendingMarker(null);
      setTool('idle');
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      savingMarkerRef.current = false;
    }
  }

  async function finishArea() {
    if (!pendingArea || draftPoints.length < INCIDENT_CONFIG.areaMinPoints) return;
    if (savingMarkerRef.current) return;
    const sessionId = getSessionId(token);
    if (!sessionId) return;
    savingMarkerRef.current = true;
    setError(null);

    try {
      const response = await createMarker(token, {
        sessionId,
        id: pendingArea.id,
        kind: 'area',
        markerType: null,
        label: pendingArea.label,
        position: null,
        polygon: draftPoints,
        context: { droneId: null },
        supersedes: pendingArea.supersedes,
      });

      setState((current) =>
        current
          ? applyMarkerResult(current, response.marker, response.supersedes)
          : current,
      );
      setPendingArea(null);
      setDraftPoints([]);
      setTool('idle');
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      savingMarkerRef.current = false;
    }
  }

  function handleMapClick(lat: number, lng: number) {
    const position = { lat, lng };

    switch (tool) {
      case 'pin':
        void placePin(lat, lng);
        return;
      case 'marker':
        if (pendingMarker) void placeMarker(pendingMarker, position);
        return;
      case 'area':
        setDraftPoints((points) => [...points, position]);
        return;
      case 'context':
        setContextPosition(position);
        setTool('idle');
        return;
      default:
        return;
    }
  }

  async function sendMessage(input: {
    id: string;
    toParticipantId: string | null;
    body: string;
    photoUrl: string | null;
    context: IncidentContext;
  }): Promise<boolean> {
    const sessionId = getSessionId(token);
    if (!sessionId) return false;
    setError(null);

    try {
      const response = await createMessage(token, { sessionId, ...input });
      setState((current) =>
        current ? applyMessageResult(current, response.message) : current,
      );
      return true;
    } catch (caught) {
      setError(messageFor(caught));
      return false;
    }
  }

  async function leave() {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    const sessionId = getSessionId(token);

    try {
      if (sessionId) await leaveIncident(token, sessionId);
      incidentSocket.disconnect();
      clearIncidentSession(token);
      setSelf(null);
      setConnection('disconnected');
      setCopied(false);
      resetTools();
      setContextPosition(null);
      setName('');

      const loaded = await getIncident(token);
      setState(loaded);
      syncFromState(loaded);
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setLeaving(false);
    }
  }

  async function copyLink() {
    const shareUrl = `${window.location.origin}/incident/${token}`;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const input = document.querySelector<HTMLInputElement>(
          `[data-testid="${TESTIDS.shareLink}"]`,
        );
        input?.select();
        document.execCommand('copy');
      }
      setCopied(true);
    } catch {
      setError('Could not copy the link');
    }
  }

  /* ---------------------------- Render ---------------------------- */

  if (phase === 'loading') {
    return (
      <main
        className="incident-shell"
        data-view="loading"
        data-testid={TESTIDS.incidentView}
      >
        <div className="incident-card" data-testid={TESTIDS.incidentLoading}>
          Loading incident…
        </div>
      </main>
    );
  }

  if (phase === 'not-found') {
    return (
      <main
        className="incident-shell"
        data-view="not-found"
        data-testid={TESTIDS.incidentView}
      >
        <div
          className="incident-card incident-message-card"
          data-testid={TESTIDS.incidentNotFound}
        >
          <h1>Incident not found</h1>
          <p className="muted">
            This link is invalid, or the incident is no longer available.
          </p>
          <a
            className="btn incident-primary incident-link-button"
            href="/"
          >
            Start a new incident
          </a>
        </div>
      </main>
    );
  }

  if (phase === 'error') {
    return (
      <main
        className="incident-shell"
        data-view="error"
        data-testid={TESTIDS.incidentView}
      >
        <div className="incident-card incident-message-card">
          <h1>Could not load incident</h1>
          <p className="incident-error" role="alert">
            {error}
          </p>
          <button
            className="btn btn-primary incident-primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (!state) return null;

  const shareUrl = `${window.location.origin}/incident/${token}`;
  const serverNow = clockNow + clockOffsetRef.current;
  const elapsed = formatElapsed(serverNow - state.incident.createdAt);

  // Ended incidents are always read-only, for owner, participant or visitor
  if (state.incident.status === 'ended') {
    return (
      <EndedIncidentView
        state={state}
        self={self}
        serverNow={serverNow}
        leaving={leaving}
        error={error}
        onLeave={leave}
      />
    );
  }

  if (!self) {
    return (
      <main
        className="incident-shell"
        data-view="join"
        data-testid={TESTIDS.incidentView}
        data-incident-id={state.incident.id}
        data-incident-status={state.incident.status}
      >
        <header className="incident-hero">
          <p className="incident-eyebrow">Live incident</p>
          <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
          <p className="muted">
            Enter your name to join. No account or install.
          </p>
        </header>

        <form
          className="incident-card incident-form"
          aria-label="Join incident"
          data-testid={TESTIDS.incidentJoinForm}
          onSubmit={join}
        >
          <div className="incident-field">
            <label htmlFor="join-name">Your name</label>
            <input
              id="join-name"
              data-testid={TESTIDS.joinNameInput}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={INCIDENT_CONFIG.displayNameMaxLength}
              autoComplete="name"
              disabled={joining}
              required
            />
          </div>

          {error ? (
            <p className="incident-error" role="alert">
              {error}
            </p>
          ) : null}

          <button
            className="btn btn-primary incident-primary"
            type="submit"
            data-testid={TESTIDS.joinButton}
            disabled={joining}
          >
            {joining ? 'Joining incident…' : 'Join incident'}
          </button>
        </form>
      </main>
    );
  }

  const isOwner = self.role === 'owner';

  return (
    <main
      className="incident-shell"
      data-view="live"
      data-testid={TESTIDS.incidentView}
      data-incident-id={state.incident.id}
      data-incident-status={state.incident.status}
      data-self-participant-id={self.id}
      data-connection={connection}
      data-last-seq={state.lastSeq}
    >
      <header className="incident-top">
        <div>
          <p className="incident-eyebrow">Live incident</p>
          <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
          <div className="incident-status-row">
            <span
              className={`pill incident-status status-${state.incident.status}`}
              data-testid={TESTIDS.incidentStatus}
              data-incident-status={state.incident.status}
            >
              {state.incident.status}
            </span>
            <span className="incident-elapsed">
              Running{' '}
              <strong
                data-testid={TESTIDS.incidentElapsed}
                aria-label={`Running for ${elapsed}`}
              >
                {elapsed}
              </strong>
            </span>
          </div>
          <p className="muted">
            You are {isOwner ? 'the owner' : 'a participant'} as {self.name}
          </p>
        </div>
        <span
          className={`pill incident-connection connection-${connection}`}
          data-testid={TESTIDS.incidentConnection}
        >
          {connection}
        </span>
      </header>

      <section className="incident-card" aria-labelledby="location-heading">
        <div className="incident-card-head">
          <h2 id="location-heading">Incident map</h2>
          {pinSaving ? <span className="muted">Saving…</span> : null}
        </div>
        <IncidentMap
          location={state.location}
          markers={state.markers}
          tool={tool}
          draftPoints={draftPoints}
          panRequest={panRequest}
          onMapClick={handleMapClick}
          onCenter={centerOn}
        />
      </section>

      <MarkersPanel
        markers={state.markers}
        selfId={self.id}
        canPlacePin={isOwner}
        tool={tool}
        draftCount={draftPoints.length}
        onArmPin={armPin}
        onArmMarker={armMarker}
        onArmArea={armArea}
        onFinishArea={finishArea}
        onCancel={cancelTool}
        onCenter={centerOn}
      />

      <ChatPanel
        participants={state.participants}
        selfId={self.id}
        messages={state.messages}
        contextPosition={contextPosition}
        tool={tool}
        onArmContext={() => setTool('context')}
        onClearContext={() => setContextPosition(null)}
        onCancel={cancelTool}
        onSend={sendMessage}
        onCenter={centerOn}
      />

      <DroneMapPanel />
      <DronePanel />

      <section className="incident-card" aria-labelledby="participants-heading">
        <div className="incident-card-head">
          <h2 id="participants-heading">Participants</h2>
          <span className="muted">{state.participants.length}</span>
        </div>
        <ParticipantList participants={state.participants} selfId={self.id} />
      </section>

      {isOwner ? (
        <section className="incident-card" aria-labelledby="invite-heading">
          <div className="incident-card-head">
            <h2 id="invite-heading">Invite link</h2>
            {copied ? <span className="incident-copied">Copied</span> : null}
          </div>
          <label className="incident-sr-only" htmlFor="incident-share-url">
            Incident share link
          </label>
          <div className="incident-share-row">
            <input
              id="incident-share-url"
              className="incident-share-input"
              data-testid={TESTIDS.shareLink}
              value={shareUrl}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              className="btn"
              type="button"
              data-testid={TESTIDS.copyLinkButton}
              onClick={copyLink}
            >
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <p className="muted incident-hint">
            Anyone with this link can join this incident only, while it is live.
          </p>
        </section>
      ) : null}

      {error ? (
        <p className="incident-error" role="alert">
          {error}
        </p>
      ) : null}

      <footer className="incident-actions">
        <button
          className="btn btn-ghost"
          type="button"
          data-testid={TESTIDS.leaveIncidentButton}
          onClick={leave}
          disabled={leaving}
        >
          {leaving ? 'Leaving…' : 'Leave incident'}
        </button>
      </footer>
    </main>
  );
}