import { useEffect, useRef } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import {
  INCIDENT_CONFIG,
  type IncidentLocation,
  type IncidentMarker,
  type MapPosition,
  type MarkerType,
} from '@cockpit/protocol';
import { config } from '../config';
import { formatClock, formatCoordinates } from '../incidents/state';
import { areaTestId, markerTestId, TESTIDS } from '../testids';
import { applyTerrain, tuneScene, viewerOptions } from './cesium-viewer';

const PIN_COLOR = Cesium.Color.fromCssColorString('#f8473a');
const PIN_ENTITY_ID = 'incident:pin';
const AREA_COLOR = Cesium.Color.fromCssColorString('#f8473a');
const MARKER_COLORS: Record<MarkerType, Cesium.Color> = {
  poi: Cesium.Color.fromCssColorString('#6d8ad3'),
  hazard: Cesium.Color.fromCssColorString('#f8473a'),
  staging: Cesium.Color.fromCssColorString('#fdb022'),
  person: Cesium.Color.fromCssColorString('#78cea7'),
};

export type MapTool = 'idle' | 'pin' | 'marker' | 'area' | 'context';

export interface PanRequest {
  seq: number;
  lat: number;
  lng: number;
}

interface IncidentMapProps {
  location: IncidentLocation | null;
  markers: IncidentMarker[];
  tool: MapTool;
  draftPoints: MapPosition[];
  panRequest: PanRequest | null;
  onMapClick: (lat: number, lng: number) => void;
  onCenter: (lat: number, lng: number) => void;
}

function iconFor(marker: IncidentMarker): string {
  if (marker.kind === 'area') return '▰';
  switch (marker.markerType) {
    case 'hazard':
      return '!';
    case 'staging':
      return 'S';
    case 'person':
      return 'P';
    default:
      return '•';
  }
}

function colorFor(marker: IncidentMarker): Cesium.Color {
  if (marker.kind === 'area') return AREA_COLOR;
  return MARKER_COLORS[marker.markerType ?? 'poi'];
}

function centroid(points: MapPosition[]): MapPosition {
  const total = points.reduce(
    (acc, point) => ({ lat: acc.lat + point.lat, lng: acc.lng + point.lng }),
    { lat: 0, lng: 0 },
  );
  return { lat: total.lat / points.length, lng: total.lng / points.length };
}

function markerPosition(marker: IncidentMarker): MapPosition | null {
  if (marker.position) return marker.position;
  if (marker.polygon && marker.polygon.length > 0) return centroid(marker.polygon);
  return marker.context.position;
}

function toolHint(tool: MapTool): string {
  switch (tool) {
    case 'pin':
      return 'Tap the map to place or move the incident pin.';
    case 'marker':
      return 'Tap the map to drop the marker.';
    case 'area':
      return 'Tap the map to add area points, then press Finish area.';
    case 'context':
      return 'Tap the map to attach this location to your note.';
    default:
      return 'Choose a tool to point at a place, draw an area, or attach a location.';
  }
}

export function IncidentMap({
  location,
  markers,
  tool,
  draftPoints,
  panRequest,
  onMapClick,
  onCenter,
}: IncidentMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const pinCartesianRef = useRef<Cesium.Cartesian3 | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const lastFlownRef = useRef<string | null>(null);
  const lastPanRef = useRef(0);
  const overlayRefs = useRef(new Map<string, HTMLElement>());
  const overlayPositions = useRef(new Map<string, Cesium.Cartesian3>());

  onMapClickRef.current = onMapClick;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const viewer = new Cesium.Viewer(container, viewerOptions());
    viewerRef.current = viewer;
    tuneScene(viewer);
    void applyTerrain(viewer, config.mapTerrain);
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(
        INCIDENT_CONFIG.mapDefaultLongitude,
        INCIDENT_CONFIG.mapDefaultLatitude,
        INCIDENT_CONFIG.mapDefaultHeightM,
      ),
    });

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const cartesian =
        viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid) ??
        viewer.scene.pickPosition(movement.position);
      if (!cartesian) return;
      const cartographic = Cesium.Cartographic.fromCartesian(cartesian);
      if (!cartographic) return;
      const lat = Cesium.Math.toDegrees(cartographic.latitude);
      const lng = Cesium.Math.toDegrees(cartographic.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      onMapClickRef.current(lat, lng);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    const updateMarkerPosition = () => {
      const marker = markerRef.current;
      const pin = pinCartesianRef.current;
      if (marker && pin && !viewer.isDestroyed()) {
        const screen = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, pin);
        if (screen) {
          marker.style.visibility = 'visible';
          marker.style.left = `${screen.x}px`;
          marker.style.top = `${screen.y}px`;
        } else {
          marker.style.visibility = 'hidden';
        }
      }

      if (viewer.isDestroyed()) return;
      for (const [id, element] of overlayRefs.current) {
        const position = overlayPositions.current.get(id);
        if (!position) {
          element.style.display = 'none';
          continue;
        }
        const screen = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, position);
        if (!screen) {
          element.style.display = 'none';
          continue;
        }
        element.style.display = '';
        element.style.left = `${screen.x}px`;
        element.style.top = `${screen.y}px`;
      }
    };
    const removePostRender = viewer.scene.postRender.addEventListener(updateMarkerPosition);

    return () => {
      removePostRender();
      handler.destroy();
      viewerRef.current = null;
      overlayRefs.current.clear();
      overlayPositions.current.clear();
      viewer.destroy();
    };
  }, []);

  // Incident pin (Slice 2).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const entity = viewer.entities.getOrCreateEntity(PIN_ENTITY_ID);
    const marker = markerRef.current;

    if (!location) {
      pinCartesianRef.current = null;
      entity.show = false;
      if (marker) {
        marker.style.display = 'none';
        delete marker.dataset.lat;
        delete marker.dataset.lng;
        delete marker.dataset.updated;
      }
      viewer.scene.requestRender();
      return;
    }

    const position = Cesium.Cartesian3.fromDegrees(location.lng, location.lat, 0);
    pinCartesianRef.current = position;
    entity.show = true;
    entity.position = new Cesium.ConstantPositionProperty(position);

    if (!entity.point) {
      entity.point = new Cesium.PointGraphics({
        pixelSize: 14,
        color: PIN_COLOR,
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }
    if (!entity.label) {
      entity.label = new Cesium.LabelGraphics({
        text: 'Incident location',
        font: '12px Inter, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#1e1e20').withAlpha(0.85),
        backgroundPadding: new Cesium.Cartesian2(6, 3),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -16),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    if (marker) {
      marker.style.display = '';
      marker.dataset.lat = String(location.lat);
      marker.dataset.lng = String(location.lng);
      marker.dataset.updated = String(location.updatedAt);
    }

    const key = `${location.lat}:${location.lng}:${location.updatedAt}`;
    if (lastFlownRef.current !== key) {
      lastFlownRef.current = key;
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(location.lng, location.lat, INCIDENT_CONFIG.mapFlyHeightM),
        duration: 0.8,
      });
    }
    viewer.scene.requestRender();
  }, [location?.lat, location?.lng, location?.updatedAt]);

  // Overlay anchor positions for current markers/areas.
  useEffect(() => {
    const positions = new Map<string, Cesium.Cartesian3>();
    for (const marker of markers) {
      if (marker.status !== 'current') continue;
      const position = markerPosition(marker);
      if (position) positions.set(marker.id, Cesium.Cartesian3.fromDegrees(position.lng, position.lat, 0));
    }
    overlayPositions.current = positions;
    viewerRef.current?.scene.requestRender();
  }, [markers]);

  // Cesium geometry for current point markers and area polygons.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const keep = new Set<string>();

    for (const marker of markers) {
      if (marker.status !== 'current') continue;
      const color = colorFor(marker);
      if (marker.kind === 'area' && marker.polygon && marker.polygon.length >= 3) {
        const entityId = `area:${marker.id}`;
        keep.add(entityId);
        const entity = viewer.entities.getOrCreateEntity(entityId);
        entity.position = undefined as unknown as Cesium.PositionProperty;
        entity.point = undefined;
        if (!entity.polygon) entity.polygon = new Cesium.PolygonGraphics();
        const positions = marker.polygon.flatMap((point) => [point.lng, point.lat]);
        entity.polygon.hierarchy = new Cesium.ConstantProperty(
          new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(positions)),
        );
        entity.polygon.material = new Cesium.ColorMaterialProperty(color.withAlpha(0.25));
        entity.polygon.outline = new Cesium.ConstantProperty(true);
        entity.polygon.outlineColor = new Cesium.ConstantProperty(color.withAlpha(0.9));
        entity.polygon.outlineWidth = new Cesium.ConstantProperty(2);
      } else if (marker.position) {
        const entityId = `marker:${marker.id}`;
        keep.add(entityId);
        const entity = viewer.entities.getOrCreateEntity(entityId);
        entity.polygon = undefined;
        entity.position = new Cesium.ConstantPositionProperty(
          Cesium.Cartesian3.fromDegrees(marker.position.lng, marker.position.lat, 0),
        );
        if (!entity.point) {
          entity.point = new Cesium.PointGraphics({
            pixelSize: 12,
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          });
        }
        entity.point.color = new Cesium.ConstantProperty(color);
      }
    }

    for (const entity of viewer.entities.values.slice()) {
      const id = String(entity.id);
      if ((id.startsWith('marker:') || id.startsWith('area:')) && !keep.has(id)) {
        viewer.entities.remove(entity);
      }
    }
    viewer.scene.requestRender();
  }, [markers]);

  // Draft polygon preview while drawing an area.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    for (const entity of viewer.entities.values.slice()) {
      if (String(entity.id).startsWith('draft:')) viewer.entities.remove(entity);
    }

    if (draftPoints.length > 0) {
      draftPoints.forEach((point, index) => {
        const entity = viewer.entities.getOrCreateEntity(`draft:point:${index}`);
        entity.position = new Cesium.ConstantPositionProperty(
          Cesium.Cartesian3.fromDegrees(point.lng, point.lat, 0),
        );
        entity.point = new Cesium.PointGraphics({
          pixelSize: 8,
          color: Cesium.Color.WHITE,
          outlineColor: AREA_COLOR,
          outlineWidth: 2,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      });
    }

    if (draftPoints.length >= 2) {
      const coordinates: number[] = [];
      for (const point of draftPoints) coordinates.push(point.lng, point.lat, 0);
      if (draftPoints.length >= 3) coordinates.push(draftPoints[0].lng, draftPoints[0].lat, 0);
      const line = viewer.entities.getOrCreateEntity('draft:line');
      if (!line.polyline) {
        line.polyline = new Cesium.PolylineGraphics({
          width: 2,
          material: new Cesium.PolylineDashMaterialProperty({ color: AREA_COLOR }),
        });
      }
      line.polyline.positions = new Cesium.ConstantProperty(
        Cesium.Cartesian3.fromDegreesArrayHeights(coordinates),
      );
    }

    viewer.scene.requestRender();
  }, [draftPoints]);

  // Centre on a shared item when someone clicks its list entry or overlay.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !panRequest || panRequest.seq === lastPanRef.current) return;
    lastPanRef.current = panRequest.seq;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(panRequest.lng, panRequest.lat, INCIDENT_CONFIG.mapFlyHeightM),
      duration: 0.8,
    });
  }, [panRequest]);

  const current = markers.filter((marker) => marker.status === 'current');

  return (
    <>
      <div className="incident-map">
        <div ref={containerRef} className="incident-map-canvas" data-testid={TESTIDS.incidentMap} />
        <div
          ref={markerRef}
          className="incident-pin-marker"
          data-testid={location ? TESTIDS.incidentPin : undefined}
        >
          <span className="incident-pin-dot" aria-hidden="true" />
          <span className="incident-pin-label">Incident</span>
        </div>

        {current.map((marker) => {
          const position = markerPosition(marker);
          return (
            <button
              key={marker.id}
              type="button"
              ref={(element) => {
                if (element) overlayRefs.current.set(marker.id, element);
                else overlayRefs.current.delete(marker.id);
              }}
              className={`incident-marker-overlay ${marker.kind === 'area' ? 'incident-area-overlay' : ''}`}
              data-testid={marker.kind === 'area' ? areaTestId(marker.id) : markerTestId(marker.id)}
              data-marker-id={marker.id}
              data-marker-kind={marker.kind}
              data-marker-status={marker.status}
              title={`${marker.label} — ${marker.createdByName}, ${formatClock(marker.createdAt)}`}
              onClick={() => {
                if (position) onCenter(position.lat, position.lng);
              }}
            >
              <span
                className="incident-marker-dot"
                style={{ background: marker.kind === 'area' ? '#f8473a' : undefined }}
                aria-hidden="true"
              >
                {iconFor(marker)}
              </span>
              <span className="incident-marker-text">
                <span className="incident-marker-label">{marker.label}</span>
                <span className="incident-marker-meta">
                  {marker.createdByName} · {formatClock(marker.createdAt)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="incident-location-meta">
        {location ? (
          <>
            <span className="incident-location-coords" data-testid={TESTIDS.incidentPinPosition}>
              {formatCoordinates(location.lat, location.lng, INCIDENT_CONFIG.coordinateDecimals)}
            </span>
            <span className="muted" data-testid={TESTIDS.incidentPinUpdated}>
              Updated {formatClock(location.updatedAt)}
            </span>
          </>
        ) : (
          <span className="muted">No incident location yet.</span>
        )}
      </div>
      <p className="muted incident-hint" data-testid={TESTIDS.mapToolHint}>
        {toolHint(tool)}
      </p>
    </>
  );
}
