import type { ParticipantView } from '@cockpit/protocol';
import { participantRowTestId, TESTIDS } from '../testids';

interface ParticipantListProps {
  participants: ParticipantView[];
  selfId: string | null;
}

function roleLabel(role: ParticipantView['role']): string {
  return role === 'owner' ? 'Owner' : 'Participant';
}

export function ParticipantList({ participants, selfId }: ParticipantListProps) {
  return (
    <ul className="participant-list" aria-label="Participants" data-testid={TESTIDS.participantList}>
      {participants.map((participant) => (
        <li
          key={participant.id}
          className="participant-row"
          data-testid={participantRowTestId(participant.id)}
          data-participant-id={participant.id}
          data-participant-role={participant.role}
          data-participant-status={participant.status}
        >
          <div className="participant-main">
            <span className="participant-name">
              {participant.name}
              {participant.id === selfId ? <span className="participant-you"> (you)</span> : null}
            </span>
            <span className="participant-role">{roleLabel(participant.role)}</span>
          </div>
          <span className={`pill participant-status status-${participant.status}`}>{participant.status}</span>
        </li>
      ))}
      {participants.length === 0 ? (
        <li className="muted" data-testid={TESTIDS.participantEmpty}>
          No participants yet
        </li>
      ) : null}
    </ul>
  );
}
