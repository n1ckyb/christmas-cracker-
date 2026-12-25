# Merry Snap

A Christmas cracker for two phones. Sit beside a friend, share a QR code or six-character room code, enable motion, and gently pull your phones apart after the shared **Pull!** cue. Each phone holds its own cracker end, with immediate movement feedback when a pull is detected. The quickest valid pull gets the crown and an original Christmas joke, shown only on the winner’s phone to read aloud.

## Play

1. Open the public site directly in Safari on iPhone or Chrome on Android.
2. Choose **Pull a cracker** and let your partner scan the QR code with their phone's camera, or enter the room code on the site.
3. Both players choose **Enable motion** and hold still for calibration. Allow Motion & Orientation if prompted.
4. Choose **I'm ready to pull**, keep both pages open, and wait for **Pull!** Hold your phone securely and use a gentle movement.

Motion support and HTTPS are required; there is no touchscreen fallback. Sound can be muted, vibration is optional, and reduced-motion preferences are respected.

## Run locally

Requires Node.js 24+ and npm.

```sh
npm ci
npm run db:migrate
npm run dev
```

Open `http://localhost:3000`. Vite serves the frontend on port 3000 and proxies `/api` to the local Worker on port 3001. A phone opening a computer's plain HTTP LAN address cannot access secure motion APIs; use the hosted HTTPS site for real-phone testing. Local room data stays in ignored `.wrangler/state`.

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

`npm run build` embeds the React frontend assets into `dist/server/index.js`, a self-contained Cloudflare Worker. The Sites hosting manifest is `.openai/hosting.json`; it binds D1 as `DB`. Ordered SQL migrations and their journal live in `drizzle/` and are also copied into the Worker build. Include `.openai/`, `drizzle/`, and `dist/server/` when packaging for Sites. For an independent Cloudflare deployment, create a D1 database, replace the local placeholder `database_id` in `wrangler.jsonc`, apply migrations with `node scripts/wrangler.mjs d1 migrations apply DB --remote`, then use `npm run deploy`.

## Game protocol

- `POST /api/rooms` creates a room; `POST /api/rooms/:code/join` reserves its second seat. Both return `{code, token, seat, room}`.
- `GET /api/time` supports five-sample clock synchronization. The lowest round-trip sample sets the offset; a best round trip over 300 ms blocks readiness until synchronization improves.
- `POST /api/rooms/:code/sync` accepts a seat token, round ID, and optional `ready`, `pull`, `replay`, or `cancel` action. A pull includes its stable event ID and reaction time. Responses never reveal seat tokens.
- Two ready players start a countdown four seconds ahead. Each phone detects the first sustained acceleration burst locally and immediately submits its time relative to the cue, retrying that same event on brief failures.
- Valid reactions are 0–2000 ms. Earlier pulls are false starts. A valid reaction beats an invalid or absent pull; the fastest valid reaction wins, even when the times are only one millisecond apart. Exactly equal times use a server-side random draw, saved once so both phones agree on one winner. No valid pulls produce no winner. Only the authenticated winner receives the joke in the API response; the other player and invalid rounds receive `joke: null`. The server allows one second of delivery grace and schedules a shared snap 650 ms after deciding the result. Phones poll every 200 ms while ready for the countdown, during an active round, or during a pending snap; otherwise they poll every two seconds in the lobby. Rounds without a valid pull leave the cracker intact and invite another try.
- Revision-based conditional D1 writes prevent concurrent joins, duplicate pulls, and simultaneous replay requests from resolving twice. Replays use a new round ID. Missing heartbeats cancel an unfinished countdown; returning players must ready again. Rooms expire after 30 minutes without activity.

The detector prefers gravity-free acceleration and falls back to a continuously updated gravity estimate. Calibration samples and ongoing sensor readings remain on each phone; only the first detected reaction time is submitted. Timing is intended for casual play across devices, rather than a measurement of pulling strength.

## Browser checks

```sh
npx playwright install chromium
# With the development server running:
npm run test:e2e
```

To use a system Chromium installation, set `CHROMIUM_PATH=/path/to/chromium`. `APP_URL` can target another running instance. The two-browser game test injects synthetic motion in the test runner only; production has no sensor bypass or simulated play mode. Real iOS and Android sensor, permission, vibration, and audio behavior still require checks on physical phones.

`npm test` covers motion traces and the API against a local SQLite adapter, including concurrency, false starts, close reactions, exact-time tie-breaks, disconnects, stale rounds, and expiry. `node scripts/capture-ui.mjs` saves phone and desktop screenshots under ignored `outputs/` (set `CHROMIUM_PATH` when needed).
