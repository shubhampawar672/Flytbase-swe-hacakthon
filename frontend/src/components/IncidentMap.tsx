import { useEffect, useRef } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { INCIDENT_CONFIG, type IncidentLocation } from '@cockpit/protocol';
import { config } from '../config';
import { formatClock, formatCoordinates } from '../incidents/state';
import { TESTIDS } from '../testids';
import { applyTerrain, tuneScene, viewerOptions } from './cesium-viewer';

const PIN_COLOR = Cesium.Color.fromCssColorString('#f8473a');
const PIN_ENTITY_ID = 'incident:pin';

interface IncidentMapProps {
  location: IncidentLocation | null;
  canPlace: boolean;
  onPlace: (lat: number, lng: number) => void;
}

export function IncidentMap({ location, canPlace, onPlace }: IncidentMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const pinCartesianRef = useRef<Cesium.Cartesian3 | null>(null);
  const onPlaceRef = useRef(onPlace);
  const canPlaceRef = useRef(canPlace);
  const lastFlownRef = useRef<string | null>(null);

  onPlaceRef.current = onPlace;
  canPlaceRef.current = canPlace;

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
      if (!canPlaceRef.current) return;
      const cartesian =
        viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid) ??
        viewer.scene.pickPosition(movement.position);
      if (!cartesian) return;
      const cartographic = Cesium.Cartographic.fromCartesian(cartesian);
      if (!cartographic) return;
      const lat = Cesium.Math.toDegrees(cartographic.latitude);
      const lng = Cesium.Math.toDegrees(cartographic.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      onPlaceRef.current(lat, lng);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    const updateMarkerPosition = () => {
      const marker = markerRef.current;
      const pin = pinCartesianRef.current;
      if (!marker || !pin || viewer.isDestroyed()) return;
      const screen = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, pin);
      if (!screen) {
        marker.style.visibility = 'hidden';
        return;
      }
      marker.style.visibility = 'visible';
      marker.style.left = `${screen.x}px`;
      marker.style.top = `${screen.y}px`;
    };
    const removePostRender = viewer.scene.postRender.addEventListener(updateMarkerPosition);

    return () => {
      removePostRender();
      handler.destroy();
      viewerRef.current = null;
      viewer.destroy();
    };
  }, []);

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
      <p className="muted incident-hint">
        {canPlace ? 'Tap the map to place or move the incident pin.' : 'Only the owner can move the incident pin.'}
      </p>
    </>
  );
}
