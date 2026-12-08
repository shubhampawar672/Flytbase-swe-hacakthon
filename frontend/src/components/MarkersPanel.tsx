import { useState } from 'react';
import {
  INCIDENT_CONFIG,
  MARKER_TYPES,
  type IncidentMarker,
  type MarkerType,
} from '@cockpit/protocol';
import { formatClock } from '../incidents/state';
import { TESTIDS } from '../testids';
import type { MapTool } from './IncidentMap';

interface MarkersPanelProps {
  markers: IncidentMarker[];
  selfId: string;
  canPlacePin: boolean;
  tool: MapTool;
  draftCount: number;
  onArmPin: () => void;
  onArmMarker: (input: { markerType: MarkerType; label: string }) => void;
  onArmArea: (input: { label: string; supersedes: string | null }) => void;
  onFinishArea: () => void;
  onCancel: () => void;
  onCenter: (lat: number, lng: number) => void;
}

const TYPE_LABELS: Record<MarkerType, string> = {
  poi: 'Point of interest',
  hazard: 'Hazard',
  staging: 'Staging',
  person: 'Person seen',
};

export function MarkersPanel({
  markers,
  selfId,
  canPlacePin,
  tool,
  draftCount,
  onArmPin,
  onArmMarker,
  onArmArea,
  onFinishArea,
  onCancel,
  onCenter,
}: MarkersPanelProps) {
  const [markerType, setMarkerType] = useState<MarkerType>('poi');
  const [markerLabel, setMarkerLabel] = useState('');
  const [areaLabel, setAreaLabel] = useState('');

  const current = markers.filter((marker) => marker.status === 'current').sort((a, b) => b.createdAt - a.createdAt);
  const placingPin = tool === 'pin';
  const placingMarker = tool === 'marker';
  const drawingArea = tool === 'area';

  return (
    <section className="incident-card" aria-labelledby="markers-heading" data-testid={TESTIDS.markersPanel}>
      <div className="incident-card-head">
        <h2 id="markers-heading">Point at a place</h2>
        <span className="muted">{current.length}</span>
      </div>

      {placingPin ? (
        <div className="map-tool-active">
          <p className="muted">Tap the map to place or move the incident pin.</p>
          <button className="btn btn-ghost" type="button" data-testid={TESTIDS.markerCancelButton} onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : placingMarker ? (
        <div className="map-tool-active">
          <p className="muted">Tap the map to drop “{markerLabel}”.</p>
          <button className="btn btn-ghost" type="button" data-testid={TESTIDS.markerCancelButton} onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : drawingArea ? (
        <div className="map-tool-active">
          <p className="muted" data-testid={TESTIDS.areaDraftCount}>
            {draftCount} point{draftCount === 1 ? '' : 's'} added. Add at least {INCIDENT_CONFIG.areaMinPoints}.
          </p>
          <div className="map-tool-actions">
            <button
              className="btn btn-primary"
              type="button"
              data-testid={TESTIDS.areaFinishButton}
              onClick={onFinishArea}
              disabled={draftCount < INCIDENT_CONFIG.areaMinPoints}
            >
              Finish area
            </button>
            <button className="btn btn-ghost" type="button" data-testid={TESTIDS.areaCancelButton} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="incident-field">
            <label htmlFor="marker-type">Marker type</label>
            <select
              id="marker-type"
              data-testid={TESTIDS.markerTypeSelect}
              value={markerType}
              onChange={(event) => setMarkerType(event.target.value as MarkerType)}
            >
              {MARKER_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
          <div className="incident-field">
            <label htmlFor="marker-label">Marker label</label>
            <input
              id="marker-label"
              data-testid={TESTIDS.markerLabelInput}
              value={markerLabel}
              maxLength={INCIDENT_CONFIG.markerLabelMaxLength}
              onChange={(event) => setMarkerLabel(event.target.value)}
              placeholder="What is here?"
            />
          </div>
          <div className="map-tool-actions">
            <button
              className="btn btn-primary"
              type="button"
              data-testid={TESTIDS.markerPlaceButton}
              disabled={!markerLabel.trim()}
              onClick={() => onArmMarker({ markerType, label: markerLabel.trim() })}
            >
              Place marker
            </button>
            {canPlacePin ? (
              <button className="btn" type="button" data-testid={TESTIDS.pinPlaceButton} onClick={onArmPin}>
                Move incident pin
              </button>
            ) : null}
          </div>

          <div className="map-tool-divider" />

          <div className="incident-field">
            <label htmlFor="area-label">Area label</label>
            <input
              id="area-label"
              data-testid={TESTIDS.areaLabelInput}
              value={areaLabel}
              maxLength={INCIDENT_CONFIG.markerLabelMaxLength}
              onChange={(event) => setAreaLabel(event.target.value)}
              placeholder="e.g. No-go zone"
            />
          </div>
          <button
            className="btn"
            type="button"
            data-testid={TESTIDS.areaDrawButton}
            disabled={!areaLabel.trim()}
            onClick={() => onArmArea({ label: areaLabel.trim(), supersedes: null })}
          >
            Draw area
          </button>
        </>
      )}

      <ul className="marker-list" aria-label="Markers and areas" data-testid={TESTIDS.markerList}>
        {current.map((marker) => {
          const position = marker.position ?? marker.context.position;
          const canReplace = marker.kind === 'area' && marker.createdBy === selfId;
          return (
            <li key={marker.id} className="marker-row" data-marker-id={marker.id} data-marker-kind={marker.kind}>
              <div className="marker-row-main">
                <span className="marker-row-label">
                  <span className="marker-row-kind">{marker.kind === 'area' ? 'Area' : TYPE_LABELS[marker.markerType ?? 'poi']}</span>
                  {marker.label}
                </span>
                <span className="marker-row-meta muted">
                  {marker.createdByName} · {formatClock(marker.createdAt)}
                  {marker.kind === 'area' ? ` · v${marker.version}` : ''}
                </span>
              </div>
              <div className="marker-row-actions">
                {position ? (
                  <button className="btn btn-small" type="button" onClick={() => onCenter(position.lat, position.lng)}>
                    Center
                  </button>
                ) : null}
                {canReplace ? (
                  <button
                    className="btn btn-small"
                    type="button"
                    data-testid={TESTIDS.areaReplaceButton}
                    onClick={() => {
                      setAreaLabel(marker.label);
                      onArmArea({ label: marker.label, supersedes: marker.id });
                    }}
                  >
                    Replace
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
        {current.length === 0 ? <li className="muted">No markers or areas yet.</li> : null}
      </ul>
    </section>
  );
}
