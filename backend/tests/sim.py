"""Fake GPS runners for tests (and for demoing the live view without going out)."""
import math
import random

from app.engine.tracker import Ping
from app.geo.ground import Ground
from app.geo.tracks import ClosedTrack


def gauss2(rng: random.Random, sigma: float) -> tuple[float, float]:
    return rng.gauss(0, sigma), rng.gauss(0, sigma)


def simulate_run(ground: Ground, track: ClosedTrack, speed_ms: float, laps: float,
                 noise_m: float = 3.0, offset_m: float = 0.6, start_s: float = 0.0,
                 t0: float = 1_700_000_000.0, hz: float = 1.0, seed: int = 1,
                 clockwise: bool = False) -> list[Ping]:
    rng = random.Random(seed)
    total = track.length * laps
    n = int(total / speed_ms * hz) + 1
    pings = []
    for k in range(n + 1):
        t = k / hz
        dist = min(speed_ms * t, total)
        s = start_s + (-dist if clockwise else dist)
        x, y = track.point_at(s, offset_m)
        nx, ny = gauss2(rng, noise_m)
        lat, lng = ground.proj.to_latlng(x + nx, y + ny)
        pings.append(Ping(lat=lat, lng=lng, accuracy=max(3.0, noise_m * 1.5), ts=t0 + t))
    return pings


def at_xy(ground: Ground, x: float, y: float, ts: float, acc: float = 4.0) -> Ping:
    lat, lng = ground.proj.to_latlng(x, y)
    return Ping(lat=lat, lng=lng, accuracy=acc, ts=ts)


def walk_loop_latlng(ground: Ground, track: ClosedTrack, step_m: float = 3.0,
                     noise_m: float = 2.0, seed: int = 7) -> list[list[float]]:
    rng = random.Random(seed)
    out = []
    n = int(track.length / step_m)
    for k in range(n):
        x, y = track.point_at(k * step_m)
        dx, dy = gauss2(rng, noise_m)
        out.append(list(ground.proj.to_latlng(x + dx, y + dy)))
    return out


def irregular_loop(n: int = 240) -> list[tuple[float, float]]:
    """A bumpy outer path around the 400 m track, like a real boundary path."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        r = 1 + 0.06 * math.sin(3 * a) + 0.03 * math.cos(5 * a)
        pts.append((105 * r * math.cos(a), 68 * r * math.sin(a)))
    return pts
