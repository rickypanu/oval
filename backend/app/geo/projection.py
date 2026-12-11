"""Convert GPS lat/lng to local metres (x, y) around the ground and back.

Equirectangular projection is accurate to centimetres over a few hundred metres,
which is all a sports ground needs. The frame is rotated by `angle_deg` so that
the 400 m track's long axis lies along +x.
"""
import math

M_PER_DEG_LAT = 110_574.0
M_PER_DEG_LNG_EQUATOR = 111_320.0


class LocalProjector:
    def __init__(self, lat0: float, lng0: float, angle_deg: float = 0.0):
        self.lat0 = lat0
        self.lng0 = lng0
        self.m_per_deg_lng = M_PER_DEG_LNG_EQUATOR * math.cos(math.radians(lat0))
        a = math.radians(angle_deg)  # long axis angle, counter-clockwise from east
        self._ca, self._sa = math.cos(a), math.sin(a)

    def to_enu(self, lat: float, lng: float) -> tuple[float, float]:
        """Unrotated east/north metres from the origin."""
        return (lng - self.lng0) * self.m_per_deg_lng, (lat - self.lat0) * M_PER_DEG_LAT

    def to_xy(self, lat: float, lng: float) -> tuple[float, float]:
        e, n = self.to_enu(lat, lng)
        # rotate by -angle so the track axis becomes +x
        return e * self._ca + n * self._sa, -e * self._sa + n * self._ca

    def to_latlng(self, x: float, y: float) -> tuple[float, float]:
        e = x * self._ca - y * self._sa
        n = x * self._sa + y * self._ca
        return self.lat0 + n / M_PER_DEG_LAT, self.lng0 + e / self.m_per_deg_lng
