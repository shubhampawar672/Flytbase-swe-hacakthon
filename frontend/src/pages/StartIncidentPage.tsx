import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { INCIDENT_CONFIG } from '@cockpit/protocol';
import { createIncident } from '../api/incidents';
import { newSessionId, setDisplayName, setSessionId } from '../incident-session';
import { TESTIDS } from '../testids';

export function StartIncidentPage() {
  const navigate = useNavigate();
  const [incidentName, setIncidentName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startIncident(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const sessionId = newSessionId();
      const result = await createIncident({
        name: incidentName,
        ownerName,
        sessionId,
      });
      setSessionId(result.token, sessionId);
      setDisplayName(result.token, ownerName.trim());
      navigate(`/incident/${result.token}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start the incident');
    } finally {
      setStarting(false);
    }
  }

  return (
    <main className="incident-shell" data-view="start" data-testid={TESTIDS.incidentView}>
      <header className="incident-hero">
        <p className="incident-eyebrow">Live Incident Response</p>
        <h1>Start an incident</h1>
        <p className="muted">
          Bring the drone picture and everyone responding onto one shared live page.
        </p>
      </header>

      <form
        className="incident-card incident-form"
        aria-label="Start incident"
        data-testid={TESTIDS.incidentStartForm}
        onSubmit={startIncident}
      >
        <div className="incident-field">
          <label htmlFor="incident-name">Incident name</label>
          <input
            id="incident-name"
            data-testid={TESTIDS.incidentNameInput}
            value={incidentName}
            onChange={(event) => setIncidentName(event.target.value)}
            maxLength={INCIDENT_CONFIG.incidentNameMaxLength}
            autoComplete="off"
            required
          />
        </div>
        <div className="incident-field">
          <label htmlFor="owner-name">Your name</label>
          <input
            id="owner-name"
            data-testid={TESTIDS.ownerNameInput}
            value={ownerName}
            onChange={(event) => setOwnerName(event.target.value)}
            maxLength={INCIDENT_CONFIG.displayNameMaxLength}
            autoComplete="name"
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
          data-testid={TESTIDS.startIncidentButton}
          disabled={starting}
        >
          {starting ? 'Starting incident…' : 'Start incident'}
        </button>
      </form>

      <p className="incident-footer-link">
        <a href="/cockpit">Open the drone cockpit</a>
      </p>
    </main>
  );
}
