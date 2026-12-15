/**
 * "You are here": this phone's GPS on the ground map (only on this phone, never sent anywhere from here).
 * Hidden when you're more than 2 km from the ground; then the map offers directions instead.
 */
import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { useEffect, useMemo, useState } from 'react';

import { projector, unprojector } from './groundEdit';
import type { GroundInfo } from './types';

export type MyPos = { x: number; y: number; acc: number; speed: number | null; km: number };
const NEAR_KM = 2;

export function useMyPosition(enabled: boolean, ground: GroundInfo | null): MyPos | null {
  const toXY = useMemo(() => (ground ? projector(ground.origin, ground.angle_deg) : null), [ground?.origin?.lat, ground?.origin?.lng, ground?.angle_deg]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pos, setPos] = useState<MyPos | null>(null);
  useEffect(() => {
    if (!enabled || !toXY) return;
    let sub: Location.LocationSubscription | null = null;
    let stop = false;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') return;
        const s = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 1 }, (l) => {
          const [x, y] = toXY(l.coords.latitude, l.coords.longitude);
          const sp = l.coords.speed;
          setPos({ x, y, acc: l.coords.accuracy ?? 30, speed: sp != null && sp >= 0 ? sp : null, km: Math.hypot(x, y) / 1000 });
        });
        if (stop) s.remove(); else sub = s;
      } catch {
        /* no GPS: the map just doesn't show the blue dot */
      }
    })();
    return () => { stop = true; sub?.remove(); };
  }, [enabled, toXY]);
  return pos;
}

export const isNear = (p: MyPos | null): boolean => !!p && p.km <= NEAR_KM;

/** Walking directions in Google Maps to the main gate (or the middle of the ground). */
export function openDirections(ground: GroundInfo) {
  const gates = (ground.landmarks ?? []).filter((l) => l.kind === 'gate');
  const gate = gates.find((g) => /main/i.test(g.name)) ?? gates[0];
  const at = gate ? unprojector(ground.origin, ground.angle_deg)(gate.x, gate.y) : ground.origin;
  const url = `https://www.google.com/maps/dir/?api=1&destination=${at.lat.toFixed(6)},${at.lng.toFixed(6)}&travelmode=walking`;
  Linking.openURL(url).catch(() => {});
}
