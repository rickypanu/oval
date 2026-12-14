/** Same maths as backend/app/geo/projection.py: lat/lng <-> local metres of the ground. */
const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG_EQ = 111_320;

export function makeProjector(lat0: number, lng0: number, angleDeg: number) {
  const mLng = M_PER_DEG_LNG_EQ * Math.cos((lat0 * Math.PI) / 180);
  const a = (angleDeg * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a);
  return {
    toXY(lat: number, lng: number): [number, number] {
      const e = (lng - lng0) * mLng, n = (lat - lat0) * M_PER_DEG_LAT;
      return [e * ca + n * sa, -e * sa + n * ca];
    },
    /** move a lat/lng by metres east / north */
    offset(lat: number, lng: number, east: number, north: number): [number, number] {
      return [lat + north / M_PER_DEG_LAT, lng + east / mLng];
    },
  };
}

export function rectCorners(x: number, y: number, angleDeg: number, length: number, width: number): [number, number][] {
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => {
    const du = (u * length) / 2, dv = (v * width) / 2;
    return [x + du * c - dv * s, y + du * s + dv * c] as [number, number];
  });
}
