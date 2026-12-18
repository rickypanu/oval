export type P = [number, number];

/** What the Ground tab's buttons can ask either map (2D or 3D) to do. */
export type MapHandle = {
  zoomBy: (factor: number) => void;          // >1 zooms in
  locate: (x: number, y: number) => void;    // centre on a spot (your blue dot)
  north: () => void;                         // turn so north is up / facing north
  fit: () => void;                           // the whole ground
  focus: (pts: P[]) => void;                 // fly to a place (its outline)
  flyTo?: (lat: number, lng: number, zoom?: number) => void;       // any spot on the real map (search results)
  basemap?: (mode: 'map' | 'satellite') => void;   // street map or satellite photos
  pin?: (pin: { lat: number; lng: number; name: string } | null) => void;
};
