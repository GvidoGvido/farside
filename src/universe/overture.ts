// Building outlines from Overture Maps (CDLA/ODbL): OpenStreetMap's buildings merged with Microsoft's and Google's
// machine-traced footprints, so towns OpenStreetMap has few buildings for (much of Africa and Asia, suburbs everywhere)
// are built too; heights, floor counts and roof and facade colours where known; tall buildings in parts (Burj Khalifa's
// setbacks). One planet-wide PMTiles file read by byte ranges, z14 vector tiles, the same grid as OpenFreeMap's.
// Online only (a range-read archive can't be saved for offline use): OpenFreeMap's buildings stand in otherwise.
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

export const OVERTURE_BUILDINGS = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/buildings.pmtiles';
export const OVERTURE_CREDIT = 'Overture Maps';
let archive: PMTiles | null = null, broken = false;

/** The z14 tile, or null (offline, unreachable, or no buildings there). */
export async function overtureTile(x: number, y: number, z: number, signal?: AbortSignal): Promise<VectorTile | null> {
  if (broken || !navigator.onLine) return null;
  try {
    archive ??= new PMTiles(OVERTURE_BUILDINGS);
    const t = await Promise.race([archive.getZxy(z, x, y, signal), new Promise<null>((r) => setTimeout(() => r(null), 12000))]);
    return t?.data ? new VectorTile(new Pbf(new Uint8Array(t.data))) : null;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return null;
    // the archive itself unreachable (moved, refused): stop asking for this session
    if (/40[34]|fetch|Network/i.test(String((e as Error)?.message ?? e))) { broken = true; console.info('[farside] Overture buildings unavailable; OpenStreetMap only', e); }
    return null;
  }
}

const hexColor = (v: unknown) => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? (v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`) : null);
/** Heights (metres) and colours from an Overture building or building part. */
export function overtureProps(p: Record<string, unknown>) {
  const n = (k: string) => { const v = Number(p[k]); return isFinite(v) && v > 0 ? v : null; };
  const height = n('height') ?? (n('num_floors') ? n('num_floors')! * 3.2 + 1 : null) ?? 6;
  const min = n('min_height') ?? (n('min_floor') ? n('min_floor')! * 3.2 : null) ?? 0;
  return { height, min, roof: hexColor(p.roof_color), wall: hexColor(p.facade_color) };
}
