"""Turn OpenStreetMap data (Overpass JSON) into Ovalo landmarks.

OSM often already has sports pitches (leisure=pitch + sport=*), pools,
buildings and trees mapped from aerial imagery. Mapping quality varies, so
imported landmarks are a starting point: check them over the satellite image.
"""
from .landmarks import Landmark, fit_from_walk

SPORT_TO_KIND = {
    "field_hockey": "hockey", "hockey": "hockey",
    "soccer": "football", "football": "football",
    "cricket": "cricket",
    "basketball": "basketball", "volleyball": "volleyball", "tennis": "tennis",
    "kabaddi": "kabaddi", "netball": "netball",
}


def overpass_query(lat: float, lng: float, radius_m: int = 400) -> str:
    around = f"(around:{radius_m},{lat},{lng})"
    return f"""[out:json][timeout:25];
(
  way["leisure"="pitch"]{around};
  way["leisure"="swimming_pool"]{around};
  way["building"]{around};
  way["leisure"="stadium"]{around};
  node["natural"="tree"]{around};
);
out geom;"""


def osm_to_landmarks(data: dict, max_trees: int = 400) -> list[Landmark]:
    out: list[Landmark] = []
    trees: list[list[float]] = []
    for el in data.get("elements", []):
        tags = el.get("tags", {})
        if el["type"] == "node" and tags.get("natural") == "tree":
            trees.append([el["lat"], el["lon"]])
            continue
        if el["type"] != "way" or not el.get("geometry"):
            continue
        ring = [[g["lat"], g["lon"]] for g in el["geometry"]]
        if len(ring) > 1 and ring[0] == ring[-1]:
            ring = ring[:-1]
        if len(ring) < 3:
            continue
        name = tags.get("name", "")
        if tags.get("leisure") == "pitch":
            sport = (tags.get("sport") or "").split(";")[0]
            kind = SPORT_TO_KIND.get(sport)
            if kind is None:
                continue        # running tracks etc. are handled by calibration, unknown sports skipped
            fit = fit_from_walk(ring)
            out.append(Landmark(kind=kind, name=name, surface=tags.get("surface"), **fit))
        elif tags.get("leisure") == "swimming_pool":
            out.append(Landmark(kind="swimming_pool", name=name or "Swimming pool", **fit_from_walk(ring)))
        elif "building" in tags:
            levels = tags.get("building:levels")
            height = float(tags["height"]) if tags.get("height", "").replace(".", "", 1).isdigit() else (
                3.2 * float(levels) if levels and levels.replace(".", "", 1).isdigit() else 6.0)
            lat = sum(p[0] for p in ring) / len(ring)
            lng = sum(p[1] for p in ring) / len(ring)
            out.append(Landmark(kind="building", name=name or "Building", lat=lat, lng=lng,
                                height_m=min(height, 60.0), polygon_latlng=ring))
    if trees:
        out.append(Landmark(kind="trees", name="Trees", points_latlng=trees[:max_trees]))
    return out
