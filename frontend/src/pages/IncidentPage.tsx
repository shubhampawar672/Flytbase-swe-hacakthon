import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import type { IncidentState, ParticipantView } from '@cockpit/protocol';
import { INCIDENT_CONFIG } from '@cockpit/protocol';
import { ApiError } from '../api/client';
import { getIncident, joinIncident, leaveIncident } from '../api/incidents';
import { ParticipantList } from '../components/ParticipantList';
import { config } from '../config';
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

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setState(null);
    setSelf(null);
    setError(null);
    setCopied(false);
    setConnection('disconnected');
    incidentSocket.disconnect();

    getIncident(token)
      .then(async (loaded) => {
        if (cancelled) return;
        setState(loaded);
        setPhase('ready');
        const storedSession = getSessionId(token);
        const storedName = getDisplayName(token);
        if (!storedSession || !storedName) return;
        setName(storedName);
        try {
          const result = await joinIncident(token, { name: storedName, sessionId: storedSession });
          if (cancelled) return;
          setState(result.state);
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
    const offState = incidentSocket.onState(setState);
    const offStatus = incidentSocket.onStatus(setConnection);
    incidentSocket.connect(config.apiUrl, token, sessionId);
    return () => {
      offState();
      offStatus();
      incidentSocket.disconnect();
    };
  }, [self?.id, token]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (joining || !token) return;
    setJoining(true);
    setError(null);
    const sessionId = getSessionId(token) ?? newSessionId();
    try {
      const result = await joinIncident(token, { name, sessionId });
      setSessionId(token, sessionId);
      setDisplayName(token, name.trim());
      setState(result.state);
      setSelf(result.participant);
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setJoining(false);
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
      setName('');
      const loaded = await getIncident(token);
      setState(loaded);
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
          Loading incident…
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
            disabled={joining}
          >
            {joining ? 'Joining incident…' : 'Join incident'}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main
      className="incident-shell"
      data-view="live"
      data-testid={TESTIDS.incidentView}
      data-incident-id={state.incident.id}
      data-incident-status={state.incident.status}
      data-self-participant-id={self.id}
      data-connection={connection}
    >
      <header className="incident-top">
        <div>
          <p className="incident-eyebrow">Live incident</p>
          <h1 data-testid={TESTIDS.incidentTitle}>{state.incident.name}</h1>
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

      <section className="incident-card" aria-labelledby="participants-heading">
        <div className="incident-card-head">
          <h2 id="participants-heading">Participants</h2>
          <span className="muted">{state.participants.length}</span>
        </div>
        <ParticipantList participants={state.participants} selfId={self.id} />
      </section>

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
          {leaving ? 'Leaving…' : 'Leave incident'}
        </button>
      </footer>
    </main>
  );
}
