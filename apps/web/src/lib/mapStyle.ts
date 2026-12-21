import type { StyleSpecification } from 'maplibre-gl';

/**
 * Night-tarmac cartography. Starts from OpenFreeMap's minimal Positron style
 * and repaints it: slate land, deep-teal water, faint amber highways (a nod to
 * the milestone yellow), terrain relief from open elevation tiles, and labels
 * pushed back so rider trails carry the colour.
 */
const BASE = 'https://tiles.openfreemap.org/styles/positron';
export const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const C = {
  land: '#10161b',
  park: '#122019',
  wood: '#132019',
  water: '#0a1e29',
  waterway: '#14384a',
  residential: '#141b21',
  building: '#19222a',
  path: '#1b242b',
  minor: '#212b33',
  majorCase: '#151c22',
  major: '#2c3741',
  motorway: '#4a4127',
  motorwayCase: '#1d1b13',
  rail: '#28323b',
  boundary: '#3b4853',
  label: '#7d8b96',
  labelStrong: '#aab5be',
  halo: '#0e1317',
};

let cached: Promise<StyleSpecification> | null = null;

export function loadMapStyle(): Promise<StyleSpecification> {
  cached ??= fetch(BASE)
    .then((r) => {
      if (!r.ok) throw new Error(`Map style ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    })
    .then(repaint)
    .catch((e) => {
      cached = null;
      throw e;
    });
  return cached;
}

type AnyLayer = StyleSpecification['layers'][number] & { paint?: Record<string, unknown>; layout?: Record<string, unknown> };

function repaint(style: StyleSpecification): StyleSpecification {
  const layers: AnyLayer[] = [];
  for (const raw of style.layers as AnyLayer[]) {
    const l = { ...raw, paint: { ...(raw.paint ?? {}) }, layout: { ...(raw.layout ?? {}) } } as AnyLayer;
    const id = l.id;
    if (/shield|road_shield|aeroway|label_country_3|highway-name-path/.test(id)) continue;
    const p = l.paint as Record<string, unknown>;
    switch (true) {
      case l.type === 'symbol': {
        const strong = /city|state|country/.test(id);
        p['text-color'] = strong ? C.labelStrong : C.label;
        p['text-halo-color'] = C.halo;
        p['text-halo-width'] = 1.4;
        p['text-halo-blur'] = 0.4;
        if (id.startsWith('water')) p['text-color'] = '#3f6a7e';
        if (id.startsWith('highway-name')) p['text-color'] = '#5e6c77';
        break;
      }
      case l.type === 'background':
        p['background-color'] = C.land;
        break;
      case l.type === 'raster':
        p['raster-opacity'] = 0.08;
        p['raster-saturation'] = -1;
        break;
      case id === 'water':
        p['fill-color'] = C.water;
        break;
      case id === 'waterway':
        p['line-color'] = C.waterway;
        break;
      case id === 'park':
        p['fill-color'] = C.park;
        p['fill-opacity'] = 0.6;
        break;
      case id.startsWith('landcover_wood'):
        p['fill-color'] = C.wood;
        p['fill-opacity'] = 0.55;
        break;
      case id.startsWith('landcover'):
        p['fill-color'] = '#1a2228';
        break;
      case id === 'landuse_residential':
        p['fill-color'] = C.residential;
        p['fill-opacity'] = 0.7;
        break;
      case id === 'building':
        p['fill-color'] = C.building;
        p['fill-outline-color'] = C.building;
        break;
      case id.includes('casing') && id.includes('motorway'):
        p['line-color'] = C.motorwayCase;
        break;
      case id.includes('motorway'):
        p['line-color'] = C.motorway;
        if (id.includes('subtle')) p['line-opacity'] = 0.5;
        break;
      case id.includes('casing'):
        p['line-color'] = C.majorCase;
        break;
      case id.includes('major'):
        p['line-color'] = C.major;
        if (id.includes('subtle')) p['line-opacity'] = 0.6;
        break;
      case id.includes('minor') || id.includes('pier'):
        if (l.type === 'fill') p['fill-color'] = C.path;
        else p['line-color'] = C.minor;
        break;
      case id.includes('path'):
        p['line-color'] = C.path;
        break;
      case id.includes('rail'):
        p['line-color'] = id.includes('dash') ? C.land : C.rail;
        break;
      case id.startsWith('boundary'):
        p['line-color'] = C.boundary;
        p['line-opacity'] = 0.6;
        break;
    }
    sanitize(l);
    layers.push(l);
  }

  // Relief: hillshade from open elevation tiles, slipped in under the roads.
  const roadsAt = layers.findIndex((l) => l.id === 'waterway' || l.id.startsWith('highway'));
  const hillshade = {
    id: 'kf-hillshade',
    type: 'hillshade',
    source: 'kf-dem-shade',
    paint: {
      'hillshade-shadow-color': '#03060a',
      'hillshade-highlight-color': '#3a4d59',
      'hillshade-accent-color': '#0b1217',
      'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 7, 0.65, 12, 0.5, 15, 0.3],
      'hillshade-illumination-direction': 315,
    },
  } as unknown as AnyLayer;
  layers.splice(roadsAt < 0 ? 1 : roadsAt, 0, hillshade);

  return {
    ...style,
    sources: {
      ...style.sources,
      'kf-dem-shade': { type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 13, attribution: 'Terrain: Mapzen/AWS Open Data' },
      'kf-dem': { type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
    },
    layers: layers as StyleSpecification['layers'],
  };
}

/** Drop paint properties that don't belong to the layer's type (style validation rejects them). */
function sanitize(l: AnyLayer) {
  const p = l.paint as Record<string, unknown>;
  const ok = (k: string) => {
    switch (l.type) {
      case 'symbol':
        return k.startsWith('text-') || k.startsWith('icon-');
      case 'fill':
        return k.startsWith('fill-') && !k.startsWith('fill-extrusion-');
      default:
        return k.startsWith(`${l.type}-`);
    }
  };
  for (const k of Object.keys(p)) if (!ok(k)) delete p[k];
}

/** Atmosphere for pitched, 3D views. */
export const SKY = {
  'sky-color': '#0d1722',
  'horizon-color': '#24323d',
  'fog-color': '#10161b',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.7,
  'fog-ground-blend': 0.6,
  'atmosphere-blend': 0.4,
};
