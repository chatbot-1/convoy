// Fetches real road geometry (OSRM) and elevation (Open-Meteo, Copernicus DEM)
// for the demo ride, and writes apps/api/src/demo/route-data.json.
// Run once: `npm run demo:route`. The output is committed, so the app never
// needs these services at runtime.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OSRM = 'https://router.project-osrm.org/route/v1/driving';
const MEETUP = [76.8736, 30.7073]; // NH5, Panchkula
const DHARAMPUR = [77.0119, 30.9006];
const KASAULI = [76.9653, 30.8986];

// Fictional rider homes around Chandigarh tricity. They are trimmed from the
// replay by the 500 m privacy rule anyway.
const HOMES = {
  kabir: [76.7794, 30.7333],
  meher: [76.7179, 30.7046],
  rohan: [76.842, 30.668],
  zoya: [76.8173, 30.6425],
  vikram: [76.837, 30.727],
  tanvi: [76.76, 30.723],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function route(points) {
  const coords = points.map((p) => p.join(',')).join(';');
  const res = await fetch(`${OSRM}/${coords}?overview=full&geometries=geojson`);
  if (!res.ok) throw new Error(`OSRM ${res.status}`);
  const json = await res.json();
  return json.routes[0].geometry.coordinates;
}

function hav(a, b) {
  const R = 6371008.8;
  const toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR;
  const dLon = (b[0] - a[0]) * toR;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Resample a polyline to a fixed spacing so curvature and elevation are even.
function resample(coords, step) {
  const out = [coords[0]];
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = hav(a, b);
    if (d === 0) continue;
    let pos = step - carry;
    while (pos <= d) {
      const f = pos / d;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      pos += step;
    }
    carry = d - (pos - step);
  }
  const last = coords[coords.length - 1];
  if (hav(out[out.length - 1], last) > 1) out.push(last);
  return out;
}

async function elevations(coords) {
  const out = [];
  for (let i = 0; i < coords.length; i += 100) {
    const chunk = coords.slice(i, i + 100);
    const lat = chunk.map((c) => c[1].toFixed(5)).join(',');
    const lon = chunk.map((c) => c[0].toFixed(5)).join(',');
    let tries = 0;
    for (;;) {
      const res = await fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`,
      );
      if (res.ok) {
        out.push(...(await res.json()).elevation);
        break;
      }
      if (++tries > 8) throw new Error(`Open-Meteo ${res.status}`);
      console.log('  elevation API busy, retrying in', 8 * tries, 's');
      await sleep(8000 * tries);
    }
    await sleep(1200);
  }
  return out;
}

const round = (n, p) => Math.round(n * 10 ** p) / 10 ** p;

// Elevation is sampled every 5th point (~100 m, finer than the 90 m DEM is
// worth) and linearly interpolated in between, to stay polite to the API.
async function build(points, step) {
  const geom = resample(await route(points), step);
  const every = 5;
  const idx = [];
  for (let i = 0; i < geom.length; i += every) idx.push(i);
  if (idx[idx.length - 1] !== geom.length - 1) idx.push(geom.length - 1);
  const sampled = await elevations(idx.map((i) => geom[i]));
  const ele = new Array(geom.length);
  for (let k = 0; k < idx.length - 1; k++) {
    const i0 = idx[k], i1 = idx[k + 1];
    for (let i = i0; i <= i1; i++) {
      const f = i1 === i0 ? 0 : (i - i0) / (i1 - i0);
      ele[i] = sampled[k] + (sampled[k + 1] - sampled[k]) * f;
    }
  }
  return geom.map((c, i) => [round(c[0], 6), round(c[1], 6), round(ele[i], 1)]);
}

const common = await build([MEETUP, DHARAMPUR, KASAULI], 20);
console.log('common route points', common.length);
const homes = {};
for (const [id, home] of Object.entries(HOMES)) {
  homes[id] = await build([home, MEETUP], 20);
  console.log(id, homes[id].length);
  await sleep(400);
}

const out = fileURLToPath(new URL('../apps/api/src/demo/route-data.json', import.meta.url));
writeFileSync(out, JSON.stringify({ source: 'OSRM + Open-Meteo (Copernicus DEM)', common, homes }));
console.log('wrote', out);
