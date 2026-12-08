import { useMemo, useState, type FormEvent } from 'react';
import {
  INCIDENT_CONFIG,
  type ChatMessage,
  type IncidentContext,
  type MapPosition,
  type ParticipantView,
} from '@cockpit/protocol';
import { useTelemetryStore } from '../store/telemetry.store';
import { formatClock } from '../incidents/state';
import { messageTestId, TESTIDS } from '../testids';
import type { MapTool } from './IncidentMap';

type AttachMode = 'none' | 'map' | 'drone';

interface ChatPanelProps {
  participants: ParticipantView[];
  selfId: string;
  messages: ChatMessage[];
  contextPosition: MapPosition | null;
  tool: MapTool;
  onArmContext: () => void;
  onClearContext: () => void;
  onCancel: () => void;
  onSend: (input: {
    id: string;
    toParticipantId: string | null;
    body: string;
    photoUrl: string | null;
    context: IncidentContext;
  }) => Promise<boolean>;
  onCenter: (lat: number, lng: number) => void;
}

function recipientName(message: ChatMessage, participants: ParticipantView[]): string {
  if (!message.toParticipantId) return 'Everyone';
  if (message.toName) return message.toName;
  return participants.find((participant) => participant.id === message.toParticipantId)?.name ?? 'Direct';
}

export function ChatPanel({
  participants,
  selfId,
  messages,
  contextPosition,
  tool,
  onArmContext,
  onClearContext,
  onCancel,
  onSend,
  onCenter,
}: ChatPanelProps) {
  const drones = useTelemetryStore((state) => state.devices);
  const [recipient, setRecipient] = useState('');
  const [body, setBody] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [attach, setAttach] = useState<AttachMode>('none');
  const [droneId, setDroneId] = useState('');
  const [draftId, setDraftId] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const others = participants.filter(
    (participant) => participant.id !== selfId && participant.status !== 'left',
  );
  const ordered = useMemo(() => [...messages].sort((a, b) => a.sentAt - b.sentAt), [messages]);
  const canSend =
    !sending && (body.trim().length > 0 || photoUrl.trim().length > 0) && (attach !== 'map' || contextPosition !== null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) {
      if (attach === 'map' && !contextPosition) setError('Pick a point on the map first.');
      return;
    }
    setSending(true);
    setError(null);
    const ok = await onSend({
      id: draftId,
      toParticipantId: recipient || null,
      body: body.trim(),
      photoUrl: photoUrl.trim() || null,
      context: {
        position: attach === 'map' ? contextPosition : null,
        droneId: attach === 'drone' ? droneId || null : null,
      },
    });
    setSending(false);
    if (ok) {
      setBody('');
      setPhotoUrl('');
      setDraftId(crypto.randomUUID());
      if (attach === 'map') onClearContext();
    }
  }

  return (
    <section className="incident-card" aria-labelledby="chat-heading" data-testid={TESTIDS.chatPanel}>
      <div className="incident-card-head">
        <h2 id="chat-heading">Share a note</h2>
        <span className="muted">{ordered.length}</span>
      </div>

      <ul className="chat-list" aria-label="Notes and messages" data-testid={TESTIDS.chatMessageList}>
        {ordered.map((message) => {
          const mine = message.fromParticipantId === selfId;
          const direct = message.toParticipantId !== null;
          return (
            <li
              key={message.id}
              className={`chat-message ${mine ? 'chat-message-mine' : ''}`}
              data-testid={messageTestId(message.id)}
              data-from={message.fromParticipantId}
              data-to={message.toParticipantId ?? 'all'}
              data-delivery={mine ? (message.deliveredAt ? 'delivered' : 'sent') : 'received'}
            >
              <div className="chat-message-head">
                <span className="chat-message-from">{message.fromName}</span>
                <span className={`chat-scope ${direct ? 'chat-scope-direct' : ''}`}>
                  {direct ? `→ ${recipientName(message, participants)}` : 'Everyone'}
                </span>
                <span className="muted chat-message-time">{formatClock(message.sentAt)}</span>
              </div>
              {message.body ? <p className="chat-message-body">{message.body}</p> : null}
              {message.photoUrl ? (
                <a className="chat-photo" href={message.photoUrl} target="_blank" rel="noreferrer">
                  Photo
                </a>
              ) : null}
              {message.context.position || message.context.droneId ? (
                <div className="chat-context">
                  {message.context.position ? (
                    <button
                      className="btn btn-small"
                      type="button"
                      onClick={() => {
                        if (message.context.position) onCenter(message.context.position.lat, message.context.position.lng);
                      }}
                    >
                      Map point
                    </button>
                  ) : null}
                  {message.context.droneId ? <span className="pill">Drone {message.context.droneId}</span> : null}
                </div>
              ) : null}
              {mine ? (
                <span className="chat-delivery muted">
                  {message.deliveredAt ? 'Delivered' : 'Sent'}
                </span>
              ) : null}
            </li>
          );
        })}
        {ordered.length === 0 ? (
          <li className="muted" data-testid={TESTIDS.chatEmpty}>
            No notes yet. Share a place, an area, or a photo.
          </li>
        ) : null}
      </ul>

      <form className="chat-compose" aria-label="Send a note" onSubmit={submit}>
        <div className="incident-field">
          <label htmlFor="chat-recipient">Send to</label>
          <select
            id="chat-recipient"
            data-testid={TESTIDS.chatRecipient}
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
            disabled={sending}
          >
            <option value="">Everyone</option>
            {others.map((participant) => (
              <option key={participant.id} value={participant.id}>
                {participant.name}
              </option>
            ))}
          </select>
        </div>

        <div className="incident-field">
          <label htmlFor="chat-body">Note</label>
          <textarea
            id="chat-body"
            data-testid={TESTIDS.chatBodyInput}
            value={body}
            maxLength={INCIDENT_CONFIG.messageBodyMaxLength}
            onChange={(event) => setBody(event.target.value)}
            placeholder="What did you see?"
            rows={2}
            disabled={sending}
          />
        </div>

        <div className="incident-field">
          <label htmlFor="chat-photo">Photo URL (optional)</label>
          <input
            id="chat-photo"
            data-testid={TESTIDS.chatPhotoInput}
            value={photoUrl}
            maxLength={INCIDENT_CONFIG.photoUrlMaxLength}
            onChange={(event) => setPhotoUrl(event.target.value)}
            placeholder="https://…"
            disabled={sending}
          />
        </div>

        <div className="incident-field">
          <label htmlFor="chat-attach">Attach a place (optional)</label>
          <select
            id="chat-attach"
            data-testid={TESTIDS.chatAttachSelect}
            value={attach}
            onChange={(event) => {
              const next = event.target.value as AttachMode;
              setAttach(next);
              if (next !== 'map') onClearContext();
            }}
            disabled={sending}
          >
            <option value="none">Nothing</option>
            <option value="map">Map point</option>
            <option value="drone">Drone</option>
          </select>
        </div>

        {attach === 'map' ? (
          <div className="map-tool-active">
            {contextPosition ? (
              <p className="muted" data-testid={TESTIDS.chatContextPosition}>
                Pinned {contextPosition.lat.toFixed(5)}, {contextPosition.lng.toFixed(5)}
              </p>
            ) : (
              <p className="muted">Pick a point on the map for this note.</p>
            )}
            <div className="map-tool-actions">
              {tool === 'context' ? (
                <button className="btn btn-ghost" type="button" data-testid={TESTIDS.markerCancelButton} onClick={onCancel}>
                  Cancel
                </button>
              ) : (
                <button className="btn" type="button" data-testid={TESTIDS.chatContextButton} onClick={onArmContext}>
                  {contextPosition ? 'Pick another point' : 'Pick on map'}
                </button>
              )}
            </div>
          </div>
        ) : null}

        {attach === 'drone' ? (
          <div className="incident-field">
            <label htmlFor="chat-drone">Drone</label>
            <select
              id="chat-drone"
              data-testid={TESTIDS.chatDroneSelect}
              value={droneId}
              onChange={(event) => setDroneId(event.target.value)}
              disabled={sending}
            >
              <option value="">No drone</option>
              {drones.map((drone) => (
                <option key={drone.id} value={drone.id}>
                  {drone.name ?? drone.id}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {error ? (
          <p className="incident-error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          className="btn btn-primary incident-primary"
          type="submit"
          data-testid={TESTIDS.chatSendButton}
          disabled={!canSend}
        >
          {sending ? 'Sending…' : 'Send note'}
        </button>
      </form>
    </section>
  );
}
