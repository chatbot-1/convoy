# Convoy

A group ride, replayed as one. Everyone records the ride on their own phone; Convoy merges every track into one animated map that shows who led, where the group split and regrouped, the chai stops and the big climb. It hands out awards for the things that make a group ride (never for speed) and cuts a 9:16 reel to share.

This is the web app, set up to run on one computer. Hosting and deployment come later.

## Run it

Needs Node 22.13 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
npm run dev
```

Open http://localhost:5173. The first start creates `data/convoy.db` and a demo ride: six riders from Chandigarh to Kasauli.

Phones only share GPS with pages served over https. To record on a phone on the same Wi-Fi:

```sh
npm run dev -w @convoy/api          # terminal 1
npm run dev:https -w @convoy/web    # terminal 2, prints a https://192.168.x.x:5173 address
```

Open that address on the phone and accept the self-signed certificate warning.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Pipeline tests (Vitest) |
| `npm run typecheck` | TypeScript across all packages |
| `npm run build` then `npm start` | Builds the web app and serves it with the API on http://127.0.0.1:8787 |
| `npm run reset` | Deletes `data/` (every ride, track and photo) |

Settings, all optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT`, `HOST` | `8787`, `127.0.0.1` | Where the API listens |
| `CONVOY_DATA` | `./data` | Database and uploaded photos |
| `CONVOY_API` | `http://127.0.0.1:8787` | API address the web dev server proxies to |
| `OSRM_URL` | unset | Your own OSRM server for map-matching tracks to roads. Unset, tracks never leave this computer |

## How a ride works

1. **Start a ride.** You get a ride pass: an invite link and QR code for the group.
2. **Everyone records.** Each rider opens the ride on their phone and taps Record. Points are saved on the phone (IndexedDB) and uploaded every 15 seconds, so a dead zone loses nothing. Riders who used a watch can upload a GPX or TCX file instead, and the organizer can drop in everyone's files at once.
3. **Watch it back.** The replay builds itself as tracks arrive. Photos taken on the ride land on the map at the time and place they were taken.

## Layout

```
packages/core   The replay pipeline, in TypeScript, shared by the API and the browser
apps/api        Express + SQLite: rides, riders, tracks, photos, and the replay build
apps/web        React + MapLibre: lobby, recorder, replay, reel export
```

**Pipeline** (`packages/core/src/replay.ts`):
- Clean every track (drop bad fixes, Kalman/RTS smoothing) and trim 500 m from each end for privacy.
- Put all riders on one 5-second clock and find when the group assembled.
- Project riders onto a shared reference route, then derive the leader and sweep, splits and regroups (with hysteresis), group stops, climbs, photo placement and awards.
- The result is one JSON document, stored gzipped in SQLite and rebuilt when the ride's data changes.

**Replay** (`apps/web/src/replay`): an imperative engine drives MapLibre (OpenFreeMap tiles restyled to night tarmac, with AWS terrain for hillshade and 3D) while React draws the dock, scrubber, story and panels around it.

**Reel** (`apps/web/src/replay/reel`): rendered in the browser. A hidden map renders each frame, a 2D canvas draws the overlays, and WebCodecs plus mp4-muxer encode a 1080×1920 MP4. Needs a browser with WebCodecs H.264 encoding (recent Chrome, Edge or Safari).

## Departures from the research draft

| The draft | Here | Why |
| --- | --- | --- |
| Python pipeline | TypeScript in `packages/core` | One language end to end; the browser can run the same code |
| Supabase/Postgres | SQLite file | Runs locally with nothing to install |
| Redis + BullMQ workers | Builds in-process, debounced after uploads | One machine needs no queue |
| Puppeteer + ffmpeg reel render | WebCodecs in the browser | No server-side video stack; the reel never leaves the browser |

## Credits

- Map data © OpenStreetMap contributors. Tiles by OpenFreeMap. Terrain from Mapzen/AWS Open Data.
- Icons: [Streamline](https://www.streamlinehq.com) "Atlas Line" set (free), originally by Vectopus, MIT licence.
- Fonts: Big Shoulders Display and Instrument Sans (SIL Open Font License), via Fontsource.
- The demo ride's riders and photos are made up. The photos are illustrations, not real pictures.
