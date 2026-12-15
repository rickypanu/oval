export type P = [number, number];

/** What the Ground tab's buttons can ask either map (2D or 3D) to do. */
export type MapHandle = {
  zoomBy: (factor: number) => void;          // >1 zooms in
  locate: (x: number, y: number) => void;    // centre on a spot (your blue dot)
  north: () => void;                         // turn so north is up / facing north
  fit: () => void;                           // the whole ground
  focus: (pts: P[]) => void;                 // fly to a place (its outline)
};
