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
import { createMarker, createMessage, endIncident, getIncident, getIncidentHistory, joinIncident, leaveIncident, setIncidentLocation } from '../api/incidents';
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

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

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

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), INCIDENT_CONFIG.elapsedTickMs);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setState(null);
    setSelf(null);
    setError(null);
    setCopied(false);
    setConnection('disconnected');
    setTool('idle');
    setPendingMarker(null);
    setPendingArea(null);
    setDraftPoints([]);
    setContextPosition(null);
    setPanRequest(null);
    setPinSaving(false);
    savingMarkerRef.current = false;
    incidentSocket.disconnect();

    getIncident(token, getSessionId(token) ?? undefined)
      .then(async (loaded) => {
        if (cancelled) return;
        setState(loaded);
        clockOffsetRef.current = loaded.serverTime - Date.now();
        lastSeqRef.current = loaded.lastSeq;
        setPhase('ready');
        const storedSession = getSessionId(token);
        const storedName = getDisplayName(token);
        if (!storedSession || !storedName) return;
        setName(storedName);
        try {
          const result = await joinIncident(token, { name: storedName, sessionId: storedSession });
          if (cancelled) return;
          setState(result.state);
          clockOffsetRef.current = result.state.serverTime - Date.now();
          lastSeqRef.current = result.state.lastSeq;
          setSelf(result.participant);
        } catch (caught) {
          if (cancelled) return;
          if (caught instanceof ApiError && caught.status === 404) setPhase('not-found');
          else setError(messageFor(caught));
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.status === 404) setPhase('not-found');
        else {
          setError(messageFor(caught));
          setPhase('error');
        }
      });

    return () => {
      cancelled = true;
      incidentSocket.disconnect();
    };
  }, [token]);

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
        if (next !== current) clockOffsetRef.current = next.serverTime - Date.now();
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
    if (!isBugOn('double_join') && (joining || !token)) return;
    if (isBugOn('double_join') && !token) return;
    setJoining(true);
    setError(null);
    const sessionId = getSessionId(token) ?? newSessionId();
    try {
      const result = await joinIncident(token, { name, sessionId });
      setSessionId(token, sessionId);
      setDisplayName(token, name.trim());
      setState(result.state);
      clockOffsetRef.current = result.state.serverTime - Date.now();
      lastSeqRef.current = result.state.lastSeq;
      setSelf(result.participant);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) setPhase('not-found');
      else setError(messageFor(caught));
    } finally {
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
    setPendingMarker({ id: crypto.randomUUID(), markerType: input.markerType, label: input.label });
    setTool('marker');
  }

  function armArea(input: { label: string; supersedes: string | null }) {
    setPendingArea({ id: crypto.randomUUID(), label: input.label, supersedes: input.supersedes });
    setDraftPoints([]);
    setTool('area');
  }

  function cancelTool() {
    setTool('idle');
    setPendingMarker(null);
    setPendingArea(null);
    setDraftPoints([]);
  }

  function centerOn(lat: number, lng: number) {
    setPanRequest((previous) => ({ seq: (previous?.seq ?? 0) + 1, lat, lng }));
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
      setState((current) => (current ? applyMarkerResult(current, response.marker, response.supersedes) : current));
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
      setState((current) => (current ? applyMarkerResult(current, response.marker, response.supersedes) : current));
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
    if (tool === 'pin') {
      void placePin(lat, lng);
      return;
    }
    if (tool === 'marker' && pendingMarker) {
      void placeMarker(pendingMarker, position);
      return;
    }
    if (tool === 'area') {
      setDraftPoints((points) => [...points, position]);
      return;
    }
    if (tool === 'context') {
      setContextPosition(position);
      setTool('idle');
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
      setState((current) => (current ? applyMessageResult(current, response.message) : current));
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
      setTool('idle');
      setPendingMarker(null);
      setPendingArea(null);
      setDraftPoints([]);
      setContextPosition(null);
      setName('');
      const loaded = await getIncident(token);
      setState(loaded);
      clockOffsetRef.current = loaded.serverTime - Date.now();
      lastSeqRef.current = loaded.lastSeq;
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
        const input = document.querySelector<HTMLInputElement>(`[data-testid="${TESTIDS.shareLink}"]`);
        input?.select();
        document.execCommand('copy');
      }
      setCopied(true);
    } catch {
      setError('Could not copy the link');
    }
  }

  if (phase === 'loading') {
    return (
      <main className="incident-shell" data-view="loading" data-testid={TESTIDS.incidentView}>
        <div className="incident-card" data-testid={TESTIDS.incidentLoading}>
          Loading incident?
        </div>
      </main>
    );
  }

  if (phase === 'not-found') {
    return (
      <main className="incident-shell" data-view="not-found" data-testid={TESTIDS.incidentView}>
        <div className="incident-card incident-message-card" data-testid={TESTIDS.incidentNotFound}>
          <h1>Incident not found</h1>
          <p className="muted">This link is invalid, or the incident is no longer available.</p>
          <a className="btn incident-primary incident-link-button" href="/">
            Start a new incident
          </a>
        </div>
      </main>
    );
  }

  if (phase === 'error') {
    return (
      <main className="incident-shell" data-view="error" data-testid={TESTIDS.incidentView}>
        <div className="incident-card incident-message-card">
          <h1>Could not load incident</h1>
          <p className="incident-error" role="alert">
            {error}
          </p>
          <button className="btn btn-primary incident-primary" type="button" onClick={() => window.location.reload()}>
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
          <p className="muted">Enter your name to join. No account or install.</p>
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
            disabled={isBugOn('double_join') ? false : joining}
          >
            {joining ? 'Joining incident?' : 'Join incident'}
          </button>
        </form>
      </main>
    );
  }

  // History display for ended incidents
  if (state.incident.status === 'ended' && !state.participants.some((p) => p.id === self?.id)) {
    return (
      <main
        className="incident-shell"
        data-view="ended-history"
        data-testid={TESTIDS.incidentView}
        data-incident-id={state.incident.id}
        data-incident-status={state.incident.status}
      >
        <header className="incident-hero">
          <p className="incident-eyebrow">Ended incident</p>
          <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
          <p className="muted">This incident has ended. Read-only record.</p>
        </header>

        <section className="incident-card" aria-labelledby="history-participants-heading">
          <div className="incident-card-head">
            <h2 id="history-participants-heading">Participants</h2>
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

        <section className="incident-card" aria-labelledby="history-timing-heading">
          <div className="incident-card-head">
            <h2 id="history-timing-heading">Timeline</h2>
          </div>
          <div className="incident-card-body">
            <p>
              Started:{' '}
              <strong data-testid="history-started-at">
                {new Date(state.incident.createdAt).toLocaleString()}
              </strong>
            </p>
            {state.incident.endedAt && (
              <p>
                Ended:{' '}
                <strong data-testid="history-ended-at">
                  {new Date(state.incident.endedAt).toLocaleString()}
                </strong>
              </p>
            )}
            <p>
              <strong data-testid="history-item-count">
                {state.itemCount ?? 0} items shared
              </strong>
            </p>
          </div>
        </section>

        <footer className="incident-actions">
          <button
            className="btn btn-ghost"
            type="button"
            data-testid={TESTIDS.leaveIncidentButton}
            onClick={leave}
            disabled={true}
          >
            Leave incident
          </button>
        </footer>
      </main>
    );
  }

  // History for owner only when ended
  if (state.incident.status === 'ended' && self?.role === 'owner') {
    return (
      <main
        className="incident-shell"
        data-view="ended-owner"
        data-testid={TESTIDS.incidentView}
        data-incident-id={state.incident.id}
        data-incident-status={state.incident.status}
      >
        <header className="incident-hero">
          <p className="incident-eyebrow">Ended incident</p>
          <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
          <p className="muted">Incident ended. Owner controls.</p>
        </header>

        <section className="incident-card" aria-labelledby="owner-participants-heading">
          <div className="incident-card-head">
            <h2 id="owner-participants-heading">Participants</h2>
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

        <section className="incident-card" aria-labelledby="owner-timing-heading">
          <div className="incident-card-head">
            <h2 id="owner-timing-heading">Timeline</h2>
          </div>
          <div className="incident-card-body">
            <p>
              Started:{' '}
              <strong data-testid="history-started-at">
                {new Date(state.incident.createdAt).toLocaleString()}
              </strong>
            </p>
            {state.incident.endedAt && (
              <p>
                Ended:{' '}
                <strong data-testid="history-ended-at">
                  {new Date(state.incident.endedAt).toLocaleString()}
                </strong>
              </p>
            )}
            <p>
              <strong data-testid="history-item-count">
                {state.itemCount ?? 0} items shared
              </strong>
            </p>
          </div>
        </section>

        <footer className="incident-actions">
          <button
            className="btn btn-ghost"
            type="button"
            data-testid={TESTIDS.leaveIncidentButton}
            onClick={leave}
          >
            Leave incident
          </button>
        </footer>
      </main>
    );
  }

  const ownerOnly = self.role !== 'owner';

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
              className="pill incident-status status-active"
              data-testid={TESTIDS.incidentStatus}
              data-incident-status={state.incident.status}
            >
              {state.incident.status}
            </span>
            <span className="incident-elapsed">
              Running{' '}
              <strong data-testid={TESTIDS.incidentElapsed} aria-label={`Running for ${elapsed}`}>
                {elapsed}
              </strong>
            </span>
          </div>
          <p className="muted">
            You are {self.role === 'owner' ? 'the owner' : 'a participant'} as {self.name}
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
          {pinSaving ? <span className="muted">Saving?</span> : null}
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
        canPlacePin={self.role === 'owner'}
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

      {state.incident.status === 'ended' && (
        <section className="incident-card" aria-labelledby="owner-invite-heading">
          <div className="incident-card-head">
            <h2 id="owner-invite-heading">Incident summary</h2>
          </div>
          <div className="incident-card-body" data-testid={TESTIDS.incidentWhatHappened}>
            <p>
              <strong data-testid="history-item-count">
                {state.itemCount ?? 0} items shared
              </strong>
            </p>
            <p>
              <strong data-testid="history-started-at">
                Started {formatElapsed(serverNow - state.incident.createdAt)} ago
              </strong>
            </p>
            {state.incident.endedAt && (
              <p>
                Ended {formatElapsed(serverNow - state.incident.endedAt)} ago
              </p>
            )}
          </div>
        </section>
      )}

      {self.role === 'owner' ? (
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
          {leaving ? 'Leaving?' : 'Leave incident'}
        </button>
      </footer>
    </main>
  );
}

