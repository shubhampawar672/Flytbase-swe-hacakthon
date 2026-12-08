import * as Cesium from 'cesium';
import { config, type MapTerrain, type MapTiles } from '../config';

export function createImageryProvider(kind: MapTiles): Cesium.UrlTemplateImageryProvider {
  if (kind === 'osm') {
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      credit: '© OpenStreetMap contributors',
    });
  }
  return new Cesium.UrlTemplateImageryProvider({
    url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    credit: 'Google',
  });
}

export async function applyTerrain(viewer: Cesium.Viewer, kind: MapTerrain): Promise<void> {
  if (kind !== 'world') return;
  try {
    if (config.ionToken) Cesium.Ion.defaultAccessToken = config.ionToken;
    const terrain = await Cesium.createWorldTerrainAsync();
    if (viewer.isDestroyed()) return;
    viewer.scene.terrainProvider = terrain;
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.scene.requestRender();
  } catch (e) {
    // Keep the flat ellipsoid so the map still works offline or without Cesium ion access.
    console.warn('[map] Cesium World Terrain unavailable, using flat terrain', e);
  }
}

/** Viewer options mirrored from the monorepo's cesium-map-service defaults. */
export function viewerOptions(): Cesium.Viewer.ConstructorOptions {
  return {
    animation: false,
    timeline: false,
    homeButton: false,
    infoBox: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    shouldAnimate: false,
    sceneMode: Cesium.SceneMode.SCENE3D,
    selectionIndicator: false,
    useBrowserRecommendedResolution: true,
    baseLayerPicker: false,
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    scene3DOnly: true,
    showRenderLoopErrors: false,
    targetFrameRate: 30,
    geocoder: false,
    orderIndependentTranslucency: false,
    msaaSamples: 1,
    skyAtmosphere: false,
    skyBox: false,
    shadows: false,
    contextOptions: {
      allowTextureFilterAnisotropic: false,
      webgl: { powerPreference: 'high-performance', alpha: false, failIfMajorPerformanceCaveat: false },
    },
    baseLayer: new Cesium.ImageryLayer(createImageryProvider(config.mapTiles)),
  };
}

export function tuneScene(viewer: Cesium.Viewer): void {
  const { scene } = viewer;
  scene.terrainProvider = new Cesium.EllipsoidTerrainProvider();
  scene.globe.tileCacheSize = 1000;
  scene.globe.maximumScreenSpaceError = 2;
  scene.highDynamicRange = false;
  scene.fog.enabled = false;
  scene.globe.enableLighting = false;
  scene.globe.showGroundAtmosphere = false;
  if (scene.sun) scene.sun.show = false;
  if (scene.moon) scene.moon.show = false;
  const ctrl = scene.screenSpaceCameraController;
  ctrl.minimumZoomDistance = 20;
  ctrl.maximumZoomDistance = 50000;
  ctrl.enableLook = false;
}
