import * as Location from 'expo-location';
import { useEffect } from 'react';

import { VIEWER_PING_MS, loadServerUrl, wsUrl } from './config';
import { useAuth, useLive } from './store';
import type { LiveRunner } from './types';

type ServerMsg =
  | { type: 'positions'; ts: number; runners: LiveRunner[] }
  | { type: 'locked'; runners_count: number; message: string }
  | { type: 'access'; allowed: boolean }
  | { type: 'error'; message: string };

/**
 * Keeps a WebSocket to /ws/live open while the Ground screen is mounted, and
 * keeps telling the server where this viewer is (only people at the ground,
 * or within 20 m of it, receive positions).
 */
export function useLiveSocket(enabled: boolean): void {
  const token = useAuth((s) => s.token);

  useEffect(() => {
    if (!enabled || !token) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 1000;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const live = useLive.getState();

    const sendLocation = async () => {
      try {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        ws?.send(JSON.stringify({
          type: 'viewer_location',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? 50,
        }));
      } catch {
        /* GPS not ready yet; next tick will retry */
      }
    };

    const connect = async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        live.setLocked('Allow location so we can check you are at the ground.', 0);
        return;
      }
      await loadServerUrl();
      ws = new WebSocket(`${wsUrl()}/ws/live?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        retry = 1000;
        live.setConnected(true);
        sendLocation();
        pingTimer = setInterval(sendLocation, VIEWER_PING_MS);
      };
      ws.onmessage = (ev) => {
        let msg: ServerMsg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.type === 'positions') useLive.getState().setRunners(msg.runners);
        else if (msg.type === 'locked') useLive.getState().setLocked(msg.message, msg.runners_count);
        else if (msg.type === 'access') useLive.getState().setAccess(msg.allowed ? 'allowed' : 'locked');
      };
      ws.onclose = () => {
        live.setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!closed) {
          reconnectTimer = setTimeout(connect, retry);
          retry = Math.min(retry * 2, 15000);
        }
      };
      ws.onerror = () => ws?.close();
    };

    connect();
    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled, token]);
}
