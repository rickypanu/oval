/**
 * Search for any place in Chandigarh (shops, cafés, hospitals, sectors, streets…) with Photon, a free search over
 * OpenStreetMap. Only used while the person types in the search box.
 */
export type GeoHit = { id: string; name: string; sub: string; kind: string; lat: number; lng: number; zoom?: number };

/** Well-known places, shown before you type anything (positions are approximate; search finds exact spots). */
export const CHANDIGARH_POPULAR: GeoHit[] = [
  { id: 'c-city', name: 'Whole Chandigarh', sub: 'See the entire city', kind: 'place', lat: 30.7333, lng: 76.7794, zoom: 11.6 },
  { id: 'c-sukhna', name: 'Sukhna Lake', sub: 'Lake, walking & cycling track', kind: 'park', lat: 30.7421, lng: 76.8188 },
  { id: 'c-rock', name: 'Rock Garden', sub: 'Sector 1', kind: 'park', lat: 30.7525, lng: 76.8101 },
  { id: 'c-capitol', name: 'Capitol Complex', sub: 'Sector 1', kind: 'office', lat: 30.7589, lng: 76.8033 },
  { id: 'c-s17', name: 'Sector 17 Plaza', sub: 'City centre', kind: 'shop', lat: 30.7410, lng: 76.7840 },
  { id: 'c-rose', name: 'Rose Garden', sub: 'Sector 16', kind: 'park', lat: 30.7466, lng: 76.7810 },
  { id: 'c-pgi', name: 'PGIMER', sub: 'Sector 12', kind: 'health', lat: 30.7648, lng: 76.7757 },
  { id: 'c-isbt17', name: 'ISBT Sector 17', sub: 'Bus station', kind: 'bus', lat: 30.7388, lng: 76.7855 },
  { id: 'c-isbt43', name: 'ISBT Sector 43', sub: 'Bus station', kind: 'bus', lat: 30.7196, lng: 76.7473 },
  { id: 'c-rail', name: 'Chandigarh Railway Station', sub: 'Railway', kind: 'bus', lat: 30.7046, lng: 76.8219 },
  { id: 'c-elante', name: 'Elante Mall', sub: 'Industrial Area Phase 1', kind: 'shop', lat: 30.7058, lng: 76.8013 },
  { id: 'c-airport', name: 'Chandigarh Airport', sub: 'Shaheed Bhagat Singh Intl', kind: 'bus', lat: 30.6735, lng: 76.7885 },
];

// Chandigarh and its edge: west, south, east, north
const BBOX = '76.62,30.60,76.92,30.86';
const CENTRE = { lat: 30.7500, lon: 76.7700 };

const KIND: Record<string, string> = {
  cafe: 'food', restaurant: 'food', fast_food: 'food', food_court: 'food', hospital: 'health', clinic: 'health', pharmacy: 'health',
  bank: 'bank', atm: 'bank', school: 'department', college: 'department', university: 'department', library: 'library',
  park: 'park', garden: 'park', place_of_worship: 'temple', bus_station: 'bus', bus_stop: 'bus', stadium: 'sports',
  sports_centre: 'sports', pitch: 'sports', fitness_centre: 'sports', supermarket: 'shop', mall: 'shop', mobile_phone: 'shop',
};

export async function searchChandigarh(q: string, signal?: AbortSignal): Promise<GeoHit[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${CENTRE.lat}&lon=${CENTRE.lon}&bbox=${BBOX}&limit=8&lang=en`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`search ${r.status}`);
  const j = (await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[] };
  const out: GeoHit[] = [];
  for (const f of j.features ?? []) {
    const p = f.properties;
    const name = p.name || p.street;
    if (!name) continue;
    const sub = [p.name ? p.street : null, p.district || p.locality, p.city].filter(Boolean).join(', ');
    out.push({
      id: `${p.osm_type}${p.osm_id}`, name, sub, kind: KIND[p.osm_value] ?? 'place',
      lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
    });
  }
  return out;
}
