"""Import a ground traced in Google Earth (a .kml or .kmz file).

Every shape is named "type: Name", e.g. "hockey: Hockey field", "track: Main oval".
Extra numbers go in the shape's description: "fence 2", "height 6", "width 4", "lanes 6", "surface cement".

  boundary   polygon     the whole sports area ("at the ground" for live tracking)
  track      path/loop   a running loop. If an "edge" with the same name exists, "track" is one edge
  edge       path/loop     and "edge" the other: the app runs on the middle line, width = gap between them
  hockey, football, basketball, volleyball, tennis, kabaddi, netball, swimming_pool, boxing,
  climbing, court, pitch, sprint            polygon (corners) or a point (standard size)
  cricket    polygon     around the boundary circle
  building, stand, area  polygon   (height, surface, fence N / wall N = fence or wall around it)
  footpath, road, wall, fence      path   (width, height)
  trees      path        a row of trees (spacing N, default 6 m)   ·   tree   point = one tree
  gate, light            point
"""
from __future__ import annotations

import io
import math
import re
import zipfile
from dataclasses import dataclass, field
from xml.etree import ElementTree as ET

from .ground import GroundConfig, TrackConfig, fit_stadium_origin
from .landmarks import KIND_DEFAULTS, Landmark, min_area_rect
from .projection import LocalProjector

KML = "{http://www.opengis.net/kml/2.2}"
MAX_BYTES = 5 * 1024 * 1024

RECT_KINDS = {"hockey", "football", "basketball", "volleyball", "tennis", "kabaddi", "netball",
              "swimming_pool", "boxing", "climbing", "court", "pitch", "sprint"}
OUTLINE_KINDS = {"building", "stand", "area"}
LINE_KINDS = {"footpath", "road", "wall", "fence"}
POINT_KINDS = {"gate", "light"}
ALIASES = {
    "swimming pool": "swimming_pool", "pool": "swimming_pool", "rope climbing": "climbing",
    "floodlight": "light", "path": "footpath", "foot path": "footpath", "tree row": "trees",
    "sprint lanes": "sprint", "cricket pitch": "pitch", "shed": "building",
}
NUMERIC_PARAMS = ("height", "width", "fence", "wall", "roof", "lanes", "spacing", "length")


class KmlError(ValueError):
    pass


@dataclass
class Feature:
    kind: str
    label: str
    geom: str                                  # "point" | "line" | "polygon"
    coords: list[list[float]]                  # [[lat, lng], ...]
    params: dict = field(default_factory=dict)
    raw_name: str = ""


@dataclass
class ImportReport:
    shapes: int = 0
    used: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    tracks: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"shapes": self.shapes, "used": self.used, "warnings": self.warnings, "tracks": self.tracks}


# ------------------------------------------------------------------ reading
def read_kml_text(data: bytes) -> str:
    """Accepts a .kml (XML text) or a .kmz (zip with a .kml inside)."""
    if len(data) > MAX_BYTES:
        raise KmlError("file is too big (max 5 MB)")
    if data[:2] == b"PK":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                names = [n for n in z.namelist() if n.lower().endswith(".kml")]
                if not names:
                    raise KmlError("the .kmz has no .kml inside")
                name = "doc.kml" if "doc.kml" in names else names[0]
                info = z.getinfo(name)
                if info.file_size > MAX_BYTES:
                    raise KmlError("the .kml inside the .kmz is too big")
                data = z.read(name)
        except zipfile.BadZipFile as exc:
            raise KmlError("not a valid .kmz file") from exc
    text = data.decode("utf-8-sig", errors="replace")
    if "<!DOCTYPE" in text or "<!ENTITY" in text:      # never expand entities from an uploaded file
        raise KmlError("KML with DOCTYPE/ENTITY declarations is not accepted")
    return text


def _coords(el) -> list[list[float]]:
    out = []
    for tok in (el.text or "").split():
        parts = tok.split(",")
        if len(parts) >= 2:
            lng, lat = float(parts[0]), float(parts[1])
            if -90 <= lat <= 90 and -180 <= lng <= 180:
                out.append([lat, lng])
    return out


_TAGS = re.compile(r"<[^>]+>")


def parse_params(desc: str, raw_name: str = "") -> dict:
    """'fence 2', 'height: 6', 'width=4', 'surface cement' -> {"fence": 2.0, ..., "surface": "cement"}."""
    text = _TAGS.sub(" ", desc or "").lower()
    if raw_name and text.strip() == raw_name.strip().lower():
        return {}                                    # description just repeats the name
    params: dict = {}
    for key in NUMERIC_PARAMS:
        m = re.search(rf"\b{key}\s*[:=]?\s*(\d+(?:\.\d+)?)", text)
        if m:
            params[key] = float(m.group(1))
    m = re.search(r"\bsurface\s*[:=]?\s*([a-z]+)", text)
    if m:
        params["surface"] = m.group(1)
    if "lanes" in params:
        params["lanes"] = int(params["lanes"])
    return params


def split_name(raw: str) -> tuple[str | None, str]:
    """'hockey: Hockey field' -> ('hockey', 'Hockey field'); 'gate:Gate near GH' works too."""
    raw = (raw or "").strip()
    if ":" in raw:
        kind, label = raw.split(":", 1)
    else:
        kind, label = raw, ""
    kind = re.sub(r"\s+", " ", kind.strip().lower())
    kind = ALIASES.get(kind, kind).replace(" ", "_")
    label = label.strip().rstrip(".").strip()
    if kind not in KIND_DEFAULTS and kind not in {"boundary", "track", "edge", "tree"}:
        return None, raw
    return kind, label


def parse_features(text: str) -> tuple[list[Feature], list[str]]:
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        raise KmlError(f"not valid KML: {exc}") from exc
    features, warnings = [], []
    for pm in root.iter(KML + "Placemark"):
        raw_name = (pm.findtext(KML + "name") or "").strip()
        kind, label = split_name(raw_name)
        params = parse_params(pm.findtext(KML + "description") or "", raw_name)
        geoms = []
        for el in pm.iter():
            tag = el.tag.replace(KML, "")
            if tag == "Point":
                geoms.append(("point", el.find(KML + "coordinates")))
            elif tag == "LineString":
                geoms.append(("line", el.find(KML + "coordinates")))
            elif tag == "Polygon":
                geoms.append(("polygon", el.find(f"{KML}outerBoundaryIs/{KML}LinearRing/{KML}coordinates")))
        if kind is None:
            warnings.append(f'"{raw_name}": skipped, name should look like "type: Name" (e.g. "court: Court 1")')
            continue
        for geom, cel in geoms:
            if cel is None:
                continue
            pts = _coords(cel)
            if geom == "polygon" and len(pts) > 1 and pts[0] == pts[-1]:
                pts = pts[:-1]                        # KML repeats the first point at the end
            if not pts:
                continue
            features.append(Feature(kind, label or KIND_DEFAULTS.get(kind, {}).get("label", kind.title()),
                                    geom, pts, dict(params), raw_name))
    return features, warnings


# ------------------------------------------------------------------ geometry helpers (east/north metres)
def _closed_loop(pts: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if len(pts) > 2 and math.dist(pts[0], pts[-1]) < 0.01:
        pts = pts[:-1]
    return pts


def _loop_length(pts) -> float:
    return sum(math.dist(pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts)))


def _resample_loop(pts, step: float) -> list[tuple[float, float]]:
    pts = _closed_loop(pts)
    n = len(pts)
    cum = [0.0]
    for i in range(n):
        cum.append(cum[-1] + math.dist(pts[i], pts[(i + 1) % n]))
    total = cum[-1]
    count = max(8, round(total / step))
    out, seg = [], 0
    for k in range(count):
        s = total * k / count
        while cum[seg + 1] < s:
            seg += 1
        a, b = pts[seg], pts[(seg + 1) % n]
        t = (s - cum[seg]) / ((cum[seg + 1] - cum[seg]) or 1)
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _nearest_on_loop(p, loop) -> tuple[float, float]:
    best, best_d = loop[0], float("inf")
    n = len(loop)
    for i in range(n):
        a, b = loop[i], loop[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L2 = dx * dx + dy * dy or 1e-9
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
        q = (a[0] + dx * t, a[1] + dy * t)
        d = math.dist(p, q)
        if d < best_d:
            best, best_d = q, d
    return best


def middle_line(edge_a, edge_b) -> tuple[list[tuple[float, float]], float]:
    """Centre line between two traced edges of a running path, and the path's width (median gap)."""
    a = _resample_loop(edge_a, 1.0)
    b = _closed_loop(list(edge_b))
    mids, gaps = [], []
    for p in a:
        q = _nearest_on_loop(p, b)
        mids.append(((p[0] + q[0]) / 2, (p[1] + q[1]) / 2))
        gaps.append(math.dist(p, q))
    gaps.sort()
    width = gaps[len(gaps) // 2]
    # light smoothing of the mid line only (both edges are already hand-traced), then even spacing
    n = len(mids)
    sm = [(sum(mids[(i + k) % n][0] for k in (-1, 0, 1)) / 3, sum(mids[(i + k) % n][1] for k in (-1, 0, 1)) / 3)
          for i in range(n)]
    return _resample_loop(sm, 2.0), width


def _bearing_of_nearest_edge(p, ring) -> float | None:
    best, best_d = None, float("inf")
    for i in range(len(ring)):
        a, b = ring[i], ring[(i + 1) % len(ring)]
        q = _nearest_on_loop(p, [a, b]) if a != b else a
        d = math.dist(p, q)
        if d < best_d:
            best_d, best = d, math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    return best if best_d < 40 else None


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:30] or "x"


# ------------------------------------------------------------------ building the ground
def build_ground(features: list[Feature], base: GroundConfig | None = None,
                 report: ImportReport | None = None) -> tuple[GroundConfig, ImportReport]:
    report = report or ImportReport()
    report.shapes += len(features)
    base = base or GroundConfig()
    if not features:
        raise KmlError("no shapes found in the file (are they inside the folder you saved?)")

    all_pts = [p for f in features for p in f.coords]
    lat0 = sum(p[0] for p in all_pts) / len(all_pts)
    lng0 = sum(p[1] for p in all_pts) / len(all_pts)
    enu = LocalProjector(lat0, lng0, 0.0)            # east/north metres for all the maths

    def to_m(coords):
        return [enu.to_enu(lat, lng) for lat, lng in coords]

    def to_ll(xy):
        return [list(enu.to_latlng(x, y)) for x, y in xy]

    def used(f: Feature, note: str = ""):
        report.used.append(f"{f.raw_name}{(' — ' + note) if note else ''}")

    # ---- boundary
    boundaries = [f for f in features if f.kind == "boundary" and f.geom == "polygon" and len(f.coords) >= 3]
    boundary_ll = None
    if boundaries:
        big = max(boundaries, key=lambda f: abs(_signed_area(to_m(f.coords))))
        boundary_ll = big.coords
        used(big)
        if len(boundaries) > 1:
            report.warnings.append("several boundary shapes: used the biggest one")
    else:
        report.warnings.append('no "boundary:" polygon: "at the ground" will be estimated from the other shapes')

    # ---- tracks (+ matching edges)
    tracks: list[TrackConfig] = []
    edges = {f.label.lower(): f for f in features if f.kind == "edge" and f.geom in ("line", "polygon")}
    track_feats = [f for f in features if f.kind == "track" and f.geom in ("line", "polygon")]
    main_xy = None
    # the main oval: the loop that has a matching "edge", else one called "...oval...", else the first one
    main_idx = next((i for i, f in enumerate(track_feats) if f.label.lower() in edges),
                    next((i for i, f in enumerate(track_feats) if "oval" in f.label.lower()), 0))
    for i, f in enumerate(track_feats):
        loop = to_m(f.coords)
        if len(loop) < 3:
            report.warnings.append(f'"{f.raw_name}": too few points for a running loop')
            continue
        gap = math.dist(loop[0], loop[-1])
        if f.geom == "line" and gap > 30:
            report.warnings.append(f'"{f.raw_name}": the loop is open by {gap:.0f} m (closed it with a straight line)')
        edge = edges.pop(f.label.lower(), None)
        width = f.params.get("width")
        if edge is not None:
            mid, gap_w = middle_line(loop, to_m(edge.coords))
            if gap_w > 25:
                report.warnings.append(f'"{edge.raw_name}" is {gap_w:.0f} m from "{f.raw_name}": ignored it')
                mid, width_used = _resample_loop(loop, 2.0), width or 2.0
            else:
                width_used = width or round(gap_w, 2)
                used(edge, f"outer/inner edge of {f.label}")
        else:
            mid, width_used = _resample_loop(loop, 2.0), width or 2.0
        tid = "track400" if i == main_idx else _slug(f.label)
        if tid != "track400" and any(t.id == tid for t in tracks):
            tid = f"{tid}_{i}"
        if tid == "track400":
            main_xy = mid
        surface = _surface(f.params.get("surface"), default="dirt")
        if surface not in ("grass", "synthetic", "cinder", "dirt"):
            report.warnings.append(f'"{f.raw_name}": surface "{surface}" not known for a track, used dirt')
            surface = "dirt"
        lanes = int(f.params.get("lanes", 1))
        tracks.append(TrackConfig(
            id=tid, name=f.label, kind="polyline", points_latlng=[[round(a, 7), round(b, 7)] for a, b in to_ll(mid)],
            lanes=lanes, width_m=width_used, surface=surface,
            smooth_window=1,
        ))
        length = _loop_length(mid)
        report.tracks.append({"id": tid, "name": f.label, "length_m": round(length, 1), "width_m": round(width_used, 2)})
        used(f, f"{length:.1f} m loop, {width_used:.1f} m wide")
    for e in edges.values():
        report.warnings.append(f'"{e.raw_name}": no "track: {e.label}" to pair with, skipped')
    if not tracks:
        report.warnings.append('no "track:" loop: kept the standard 400 m track position')

    # ---- frame: centre + long axis of the main oval (keeps the 3D camera and old maths happy)
    if main_xy:
        origin_lat, origin_lng, angle = fit_stadium_origin(to_ll(main_xy))
    else:
        origin_lat, origin_lng, angle = base.origin_lat, base.origin_lng, base.angle_deg

    # ---- landmarks
    landmarks: list[Landmark] = []
    loose_trees: list[list[float]] = []
    boundary_m = to_m(boundary_ll) if boundary_ll else None
    counts: dict[str, int] = {}

    def new_id(kind, label):
        key = f"{kind}_{_slug(label)}"
        counts[key] = counts.get(key, 0) + 1
        return key if counts[key] == 1 else f"{key}_{counts[key]}"

    for f in features:
        k, p = f.kind, f.params
        try:
            if k in ("boundary", "track", "edge"):
                continue
            if k == "tree":
                loose_trees.extend(f.coords if f.geom == "point" else f.coords)
                used(f)
                continue
            if k == "trees":
                pts = f.coords if f.geom == "point" else _along(to_m(f.coords), p.get("spacing", 6.0),
                                                                closed=f.geom == "polygon")
                if f.geom != "point":
                    pts = to_ll(pts)
                landmarks.append(Landmark(id=new_id(k, f.label), kind="trees", name=f.label, points_latlng=pts))
                used(f, f"{len(pts)} trees")
                continue
            common = dict(id=new_id(k, f.label), kind=k, name=f.label[:60],
                          height_m=p.get("height"), surface=_surface(p.get("surface")))
            if k in LINE_KINDS:
                line = f.coords if f.geom == "line" else f.coords + [f.coords[0]]
                if len(line) < 2:
                    raise ValueError("needs a path with 2+ points")
                landmarks.append(Landmark(**common, line_latlng=line,
                                          width_m=p.get("width") or KIND_DEFAULTS[k]["width_m"]))
                used(f)
            elif k == "cricket" and f.geom == "polygon":
                xy = to_m(f.coords)
                cx, cy = sum(x for x, _ in xy) / len(xy), sum(y for _, y in xy) / len(xy)
                d = 2 * sum(math.dist((cx, cy), q) for q in xy) / len(xy)
                lat, lng = enu.to_latlng(cx, cy)
                landmarks.append(Landmark(**common, lat=lat, lng=lng, length_m=round(d, 1), width_m=round(d, 1)))
                used(f, f"{d:.0f} m across")
            elif k in RECT_KINDS or k == "cricket":
                if f.geom == "point":
                    lat, lng = f.coords[0]
                    landmarks.append(Landmark(**common, lat=lat, lng=lng, angle_deg=p.get("angle", 0.0),
                                              lanes=p.get("lanes"), roof_m=p.get("roof")))
                    used(f, "standard size at this point")
                    continue
                r = min_area_rect(to_m(f.coords))
                lat, lng = enu.to_latlng(r["x"], r["y"])
                landmarks.append(Landmark(**common, lat=lat, lng=lng, angle_deg=round(r["angle_deg"], 2),
                                          length_m=round(r["length_m"], 2), width_m=round(r["width_m"], 2),
                                          lanes=p.get("lanes"), roof_m=p.get("roof"),
                                          fence_m=p.get("fence"), wall_m=p.get("wall")))
                used(f, f'{r["length_m"]:.1f} x {r["width_m"]:.1f} m')
            elif k in OUTLINE_KINDS:
                if f.geom == "point":
                    lat, lng = f.coords[0]
                    landmarks.append(Landmark(**common, lat=lat, lng=lng))
                    used(f, "standard size at this point")
                    continue
                fence, wall = p.get("fence"), p.get("wall")
                if k == "area" and "stadium" in f.label.lower() and not fence and not wall:
                    wall = 1.5
                    report.warnings.append(f'"{f.raw_name}": no height given, drew a 1.5 m wall around it '
                                           '(add e.g. "wall 2" in its description to change)')
                landmarks.append(Landmark(**common, polygon_latlng=f.coords, fence_m=fence, wall_m=wall))
                used(f, " ".join(filter(None, [f"fence {fence:g} m" if fence else "", f"wall {wall:g} m" if wall else ""])))
            elif k in POINT_KINDS:
                lat, lng = f.coords[0] if f.geom == "point" else _centroid(f.coords)
                bearing = _bearing_of_nearest_edge(enu.to_enu(lat, lng), boundary_m) if boundary_m and k == "gate" else None
                landmarks.append(Landmark(**common, lat=lat, lng=lng, angle_deg=round(bearing or 0.0, 1),
                                          length_m=p.get("width") or KIND_DEFAULTS[k]["length_m"]))
                used(f)
            else:
                report.warnings.append(f'"{f.raw_name}": type "{k}" is not supported here, skipped')
        except ValueError as exc:
            report.warnings.append(f'"{f.raw_name}": skipped ({exc})')
    if loose_trees:
        landmarks.append(Landmark(id="trees_single", kind="trees", name="Trees", points_latlng=loose_trees))

    cfg = GroundConfig(
        name=base.name,
        origin_lat=origin_lat, origin_lng=origin_lng, angle_deg=angle,
        buffer_m=base.buffer_m,
        tracks=tracks or base.tracks,
        boundary_latlng=boundary_ll or base.boundary_latlng,
        calibrated=bool(tracks),
        track_surface=(tracks[0].surface if tracks and tracks[0].surface else base.track_surface),
        landmarks=landmarks,
    )
    return cfg, report


def _signed_area(pts) -> float:
    return 0.5 * sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
                     for i in range(len(pts)))


def _centroid(coords):
    return [sum(c[0] for c in coords) / len(coords), sum(c[1] for c in coords) / len(coords)]


def _along(pts, spacing: float, closed: bool = False) -> list[tuple[float, float]]:
    """Points about every `spacing` metres along a line (a tree row), including both ends."""
    if len(pts) == 1:
        return list(pts)
    seq = list(pts) + [pts[0]] if closed else list(pts)
    cum = [0.0]
    for a, b in zip(seq, seq[1:]):
        cum.append(cum[-1] + math.dist(a, b))
    total = cum[-1]
    if total < 1e-6:
        return [seq[0]]
    count = max(1, round(total / spacing))
    out, seg = [], 0
    for k in range(count if closed else count + 1):
        s = total * k / count
        while seg < len(seq) - 2 and cum[seg + 1] < s:
            seg += 1
        a, b = seq[seg], seq[seg + 1]
        t = (s - cum[seg]) / ((cum[seg + 1] - cum[seg]) or 1)
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _surface(value: str | None, default: str | None = None) -> str | None:
    if not value:
        return default
    v = value.lower()
    return {"mud": "dirt", "soil": "dirt", "astro": "synthetic", "astroturf": "synthetic",
            "concrete": "cement", "tartan": "synthetic"}.get(v, v)[:20]


def import_kml(data: bytes, base: GroundConfig | None = None) -> tuple[GroundConfig, ImportReport]:
    features, warnings = parse_features(read_kml_text(data))
    report = ImportReport(warnings=list(warnings))
    return build_ground(features, base, report)
