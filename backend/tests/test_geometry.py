import math

import pytest

from app.geo.geofence import convex_hull, inside_with_buffer, point_in_polygon
from app.geo.ground import Ground, GroundConfig, fit_stadium_origin
from app.geo.projection import LocalProjector
from app.geo.tracks import ClosedTrack, smooth_and_resample, stadium_track
from tests.sim import irregular_loop, walk_loop_latlng


def test_standard_track_is_400m():
    tr = stadium_track()
    assert tr.length == pytest.approx(400.0, abs=0.05)
    assert tr.ccw


def test_projection_round_trip():
    p = LocalProjector(30.761, 76.768, 37.0)
    x, y = p.to_xy(30.7621, 76.7695)
    lat, lng = p.to_latlng(x, y)
    assert lat == pytest.approx(30.7621, abs=1e-9)
    assert lng == pytest.approx(76.7695, abs=1e-9)


def test_projection_distance_is_metres():
    p = LocalProjector(30.761, 76.768)
    x1, y1 = p.to_xy(30.761, 76.768)
    x2, y2 = p.to_xy(30.761 + 100 / 110_574, 76.768)  # 100 m north
    assert math.dist((x1, y1), (x2, y2)) == pytest.approx(100, abs=0.01)


def test_project_and_point_at_agree():
    tr = stadium_track()
    for s in [0, 50, 84.39, 150, 230, 333, 399.5]:
        x, y = tr.point_at(s, offset=2.0)
        proj = tr.project(x, y)
        assert proj.s == pytest.approx(s % tr.length, abs=0.05)
        assert proj.lateral == pytest.approx(2.0, abs=0.05)  # outward is positive


def test_inside_field_is_negative_lateral():
    tr = stadium_track()
    assert tr.project(0, 0).lateral < -30


def test_wrap_delta():
    tr = stadium_track()
    assert tr.wrap_delta(5, 395) == pytest.approx(10, abs=0.02)
    assert tr.wrap_delta(395, 5) == pytest.approx(-10, abs=0.02)


def test_geofence_buffer():
    sq = [(0, 0), (10, 0), (10, 10), (0, 10)]
    assert point_in_polygon(5, 5, sq)
    assert not point_in_polygon(25, 5, sq)
    assert inside_with_buffer(25, 5, sq, 20)
    assert not inside_with_buffer(31, 5, sq, 20)
    assert len(convex_hull(sq + [(5, 5)])) == 4


def test_irregular_loop_resample_keeps_length():
    raw = ClosedTrack("o", "o", irregular_loop())
    clean = ClosedTrack("o2", "o2", smooth_and_resample(raw.pts, step=2.0, window=3))
    assert clean.length == pytest.approx(raw.length, rel=0.01)


def test_fit_stadium_origin_recovers_centre_and_angle():
    truth = Ground(GroundConfig(origin_lat=30.7605, origin_lng=76.7672, angle_deg=28.0))
    walk = walk_loop_latlng(truth, truth.tracks["track400"])
    lat0, lng0, ang = fit_stadium_origin(walk)
    assert lat0 == pytest.approx(30.7605, abs=2e-5)    # ~2 m
    assert lng0 == pytest.approx(76.7672, abs=2e-5)
    assert ang % 180 == pytest.approx(28.0, abs=1.5)
