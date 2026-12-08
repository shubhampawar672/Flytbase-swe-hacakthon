import { useEffect, useRef, useState } from 'react';
import { useFreshnessNow } from '../hooks/useFreshnessNow';
import { useTelemetryStore } from '../store/telemetry.store';
import { FreshnessBadge } from './FreshnessBadge';
import { playWhep, type WhepState } from './whep';

export function VideoTile({ deviceId, deviceName }: { deviceId: string; deviceName?: string }) {
  const now = useFreshnessNow();
  const video = useTelemetryStore((s) => s.data[deviceId]?.video);
  const lastUpdate = useTelemetryStore((s) => s.lastUpdate[deviceId]?.video);
  const socketStatus = useTelemetryStore((s) => s.socketStatus);
  const sim = useTelemetryStore((s) => s.simulatorConnected);
  const markVideoEvidence = useTelemetryStore((s) => s.markVideoEvidence);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<WhepState>('connecting');

  const enabled = video?.enabled === true && !!video.url;
  const disconnected = socketStatus !== 'connected' || sim === false;

  useEffect(() => {
    const el = videoRef.current;
    if (!enabled || !el || !video?.url) return;
    return playWhep(video.url, el, setState, () => markVideoEvidence(deviceId, Date.now()));
  }, [enabled, video?.url, deviceId, markVideoEvidence]);

  useEffect(() => {
    if (!enabled) setState('connecting');
  }, [enabled, deviceId]);

  const hasEvidence = lastUpdate !== undefined;
  const sourceAvailable = enabled && hasEvidence;
  const label = !enabled ? 'unavailable' : state === 'playing' ? 'streaming' : state === 'reconnecting' ? 'reconnecting' : 'connecting';

  return (
    <div className="video-tile incident-video-tile">
      <div className="video-header">
        <span>FPV {deviceName ? `· ${deviceName}` : ''}</span>
        <div className="video-header-right">
          <span className={`muted video-state video-state-${label}`}>{label}</span>
          <FreshnessBadge
            deviceId={deviceId}
            item="video"
            source="video"
            lastUpdateAt={lastUpdate}
            sourceAvailable={sourceAvailable}
            disconnected={disconnected || (enabled && hasEvidence && state !== 'playing')}
            now={now}
          />
        </div>
      </div>
      {enabled ? (
        <video
          data-testid={`video-player-${deviceId}`}
          data-state={state}
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="video-player"
        />
      ) : (
        <div className="video-placeholder" data-testid={`video-player-${deviceId}`} data-state="off">
          Video unavailable
        </div>
      )}
    </div>
  );
}
