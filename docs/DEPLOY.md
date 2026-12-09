# Deploying Overline

How to put Overline on the web: what gets built, where it can go, the settings a public copy needs, the optional
online side, and the checks before and after. For what Overline is and how the paid services will sit beside it, see
[VISION.md](VISION.md); for LibreCorsa's own online backend in depth, [SELF-HOSTING.md](SELF-HOSTING.md).

## In one minute

Overline is a **static website**. `npm run build` writes the whole game to `out/` (about 80 MB, under 500 files, none
over 25 MB), and any static host can serve it. There is no server to run: physics, the AI field, the race engineer,
the ghost clones and the Overlord all run in the player's browser, and the local AI runs on the player's own computer.

```sh
npm ci                          # Node 24 (what CI uses)
npm run fetch-open-content      # openly licensed cars and music into public/ (a failure here is fine)
NEXT_PUBLIC_SITE_URL=https://your.domain \
NEXT_PUBLIC_CONTACT_EMAIL=you@your.domain \
npm run build                   # → out/
npx serve out                   # try it locally before uploading
```

**Recommended host: Cloudflare Pages.** Free, global, serves `out/` as it is, reads the `_headers` file the build
writes, and is where the optional online side (a Cloudflare Worker) lives too. The repository has a workflow for it
(`.github/workflows/deploy-overline.yml`, [below](#automatic-deploys-from-github)).

## What a build contains, and what it doesn't

| Content | Where it comes from | In the build |
| --- | --- | --- |
| Overline's own cars (OR-26, OR-25, GT) and generated circuits | the repository (`public/cars/overline-*`, `public/tracks/gen_*`) | always |
| Overline's engine sounds (V6, V8) | the repository (`public/cars/overline-f1`, `overline-v8`) | always |
| Openly licensed cars and music from LibreCorsa's site | `npm run fetch-open-content`, at build time | only what arrived; the game lists only what is on disk |
| LibreCorsa's sealed content (RISE Motordrome, its hosted circuits) | not ours to serve | **never**: do not set `NEXT_PUBLIC_HOSTED_CONTENT` or `NEXT_PUBLIC_UPSTREAM_CONTENT` |

The open content is copied into your build and served by your host, so its licences travel with it:

- **CC0 and public-domain music**: nothing required.
- **CC BY 4.0 cars** (LC26, LC25, LMDh models): credit is required, and the game's Credits screen gives it. Keep it.
- **CC BY-NC-SA 4.0 cars** (the two GT3 models): **non-commercial only**. A copy that takes money in any form
  (ads, donations, a paywall, sponsorship tied to the game) must be built with `NEXT_PUBLIC_COMMERCIAL=1`, which
  leaves them out.

If `fetch-open-content` can't reach librecorsa.org, the build still works: the game just lists Overline's own cars
and circuits and plays without music.

## Settings for a public copy

Set these as environment variables at build time (they are baked into the static files).

| Variable | Needed? | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | **yes** | The address players use (`https://overline.example`). Canonical links, the sitemap and share cards. The default is a reserved, unreachable placeholder |
| `NEXT_PUBLIC_CONTACT_EMAIL` | **yes** | Privacy requests, takedowns and mods write here. The default is an undeliverable placeholder |
| `NEXT_PUBLIC_PRESS_EMAIL` | optional | Press contact; falls back to the contact address |
| `NEXT_PUBLIC_REPO_URL` | optional | The source code players are pointed to (About page, feedback, What's new). Default: `https://github.com/Isomkevin/librecorsa`. Must be the source of **this** build (see [the AGPL](#the-agpl-and-the-name)) |
| `NEXT_PUBLIC_BASE_PATH` | only under a sub-path | e.g. `/librecorsa` for `https://user.github.io/librecorsa/`. Leave empty at a domain's root |
| `NEXT_PUBLIC_STT_MODEL_HOST`, `NEXT_PUBLIC_STT_WASM_URL`, `NEXT_PUBLIC_STT_MODEL` | optional | Where local voice recognition fetches its Whisper model (default Hugging Face) and ONNX Runtime's .wasm (default jsDelivr), to self-host them; and which model (default `Xenova/whisper-tiny.en`) |
| `NEXT_PUBLIC_COMMERCIAL` | when it makes money | `1` makes the commercial build: it leaves out the non-commercial content and turns the store, paid marketplace listings and sponsor slots on (with an Overline Cloud server that runs `OVERLINE_COMMERCIAL=1`). Unset, the research build: everything playable, nothing sold, no buy button anywhere |
| `NEXT_PUBLIC_LICENCE_KEYS` | commercial build | The Overline Cloud licence key(s) to trust (its `GET /v1/licence-key`), comma-separated. Unset, the connected server's own key is trusted |
| `NEXT_PUBLIC_SUPPORT_URL` | optional | Your own tips page. Empty (the default) turns every donation prompt off. Setting it makes the copy commercial: set `NEXT_PUBLIC_COMMERCIAL=1` too |
| `NEXT_PUBLIC_ONLINE_API` | only with the online side | `/api` when your Worker serves the game (see [below](#the-online-side-optional)). Unset: the game never calls a server |
| `NEXT_PUBLIC_BUILD` | optional | The commit, shown in the developer overlay; CI sets it |

## Where to host it

### Cloudflare Pages (recommended)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Direct Upload** (or connect the GitHub
   repository; then use the workflow below rather than Cloudflare's own build, which doesn't run `fetch-open-content`).
2. Name the project (e.g. `overline`). It gets `https://overline.pages.dev`.
3. Upload `out/`, or from a terminal: `npx wrangler pages deploy out --project-name overline`.
4. **Custom domain**: the project → **Custom domains** → add `overline.example` (or `play.dungeonandgames.example`).
   Cloudflare adds the DNS record if the domain is on Cloudflare; otherwise add the CNAME it shows.
5. Rebuild with `NEXT_PUBLIC_SITE_URL` set to the final domain.

Limits that matter: 20,000 files and 25 MiB a file (Overline's build is well inside both). The `_headers` file in
`out/` is honoured (long caching for the hashed `/_next/static/` files).

### GitHub Pages

Free, from the repository itself, under `https://isomkevin.github.io/librecorsa/` unless you add a domain.

- Build with `NEXT_PUBLIC_BASE_PATH=/librecorsa` (the repository's name), or empty with a custom domain.
- Add an empty `out/.nojekyll` so the `_next` folder is served.
- `_headers` is ignored (GitHub caches for 10 minutes; fine, just slower repeat visits).
- Deploy with the `actions/upload-pages-artifact` and `actions/deploy-pages` actions, and turn Pages on in the
  repository's settings (Source: GitHub Actions).

### Netlify

Drag `out/` onto app.netlify.com/drop, or connect the repository with build command
`npm run fetch-open-content; npm run build` and publish directory `out`. `_headers` is honoured.

### Vercel

Import the repository; framework preset **Next.js** (the project's `output: "export"` makes it a static deploy).
Build command `npm run fetch-open-content; npm run build`, output directory `out`. Set the variables above in the
project's settings.

### Your own server (Nginx, Caddy, any VPS)

Copy `out/` to the server and serve it as static files over HTTPS. Two things to get right:

- **Types**: `.glb` as `model/gltf-binary`, `.ktx2` as `image/ktx2`, `.mp3` as `audio/mpeg`, `.ogg` as `audio/ogg`,
  `.webmanifest` as `application/manifest+json`.
- **Caching**: `/_next/static/` forever (`Cache-Control: public, max-age=31536000, immutable`); everything else short.

```nginx
server {
  server_name overline.example;
  root /var/www/overline/out;
  types { model/gltf-binary glb; image/ktx2 ktx2; application/manifest+json webmanifest; }
  include mime.types;
  location /_next/static/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
  location / { try_files $uri $uri.html $uri/ =404; }
  # TLS: certbot --nginx, or put it behind Cloudflare
}
```

Caddy does the same with `file_server` and automatic HTTPS.

### itch.io (as an HTML5 game)

Zip the contents of `out/` (not the folder itself), upload as **HTML**, tick "This file will be played in the
browser", and set the viewport to fullscreen. Build with an empty base path. itch.io serves each game from its own
sub-domain, so the local-AI setting below must name that address: open the game on itch.io, read the frame's
address in the browser's developer tools (an `itch.zone` address), and use that.

## The local AI on a deployed copy

The race engineer's radio and the Overlord's choice call the **player's own** local AI (Ollama or LM Studio) from
their browser. Nothing goes through your server, and with no local AI the game answers by itself. On a deployed copy:

- **Ollama must allow your site**: the player starts it with `OLLAMA_ORIGINS=https://overline.example ollama serve`
  (on Windows: set `OLLAMA_ORIGINS` in the system's environment variables, then restart Ollama). LM Studio: turn on
  **CORS** in its server settings.
- **Chrome and Edge ask once**: from Chrome 142 a public site reaching `localhost` triggers a "local network" /
  "loopback" permission prompt. The player clicks Allow once; if they block it, they can re-allow it in the site's
  settings (the padlock in the address bar).
- **HTTPS is fine**: browsers treat `http://localhost` as secure, so an HTTPS site can call it.

Say this on your site's help or download page. The README's [Local AI](../README.md#local-ai) section has the full
player instructions.

## The online side (optional)

Everything above is single-player and peer-to-peer rooms, with no backend. LibreCorsa's Cloudflare Worker
(`cloudflare/`) adds room codes, relays for strict networks, lap boards, scheduled races, a live count and optional
accounts. Each part has its own switch and the game works with any of them off. To run it for Overline:

1. In `wrangler.jsonc`, change the Worker's name, routes and the D1 / R2 names from `librecorsa-*` to your own
   (`overline-board`, `overline-ghosts`, …) and point `routes` at your domain.
2. Follow [SELF-HOSTING.md](SELF-HOSTING.md#deploying-on-your-own-cloudflare-account): create the D1 databases and R2
   buckets, apply the migrations, add the optional secrets.
3. Build with `NEXT_PUBLIC_ONLINE_API=/api` and deploy with `npx wrangler deploy` (the Worker then serves the game
   too, instead of Pages).

Costs at a small community's size sit mostly inside Cloudflare's free and $5 plans
([cloudflare/README.md](../cloudflare/README.md#what-it-costs) has the numbers). Start without it; add it when there
are players to race each other.

**Overline Cloud** (frontier models, voice, coaching) will be a separate service in its own repository, not this
Worker: see [VISION.md](VISION.md). Deploying the game never depends on it.

## Automatic deploys from GitHub

`.github/workflows/deploy-overline.yml` builds and deploys to Cloudflare Pages on every push to `main` and on demand
(Actions → Deploy Overline → Run workflow). It does nothing until you set it up:

1. **Cloudflare**: create the Pages project (above), then an API token at dash.cloudflare.com → My Profile → API
   Tokens → **Create token** → template "Edit Cloudflare Workers", or a custom token with **Account · Cloudflare
   Pages · Edit**. Note your **Account ID** (on the dashboard's right-hand side).
2. **GitHub**: the repository → Settings → Secrets and variables → Actions:
   - secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
   - variables `OVERLINE_PAGES_PROJECT` (e.g. `overline`), `OVERLINE_SITE_URL`, `OVERLINE_CONTACT_EMAIL`, and
     `OVERLINE_COMMERCIAL` (`1` or empty).
3. Push to `main`, or run the workflow by hand. It type-checks, runs the AI suites (engineer, clones, Overlord),
   fetches the open content, builds and deploys. A pull request gets the checks, not a deploy.

The workflows inherited from LibreCorsa that deploy librecorsa.org and its docs now run only in LibreCorsa's own
repository, so a push to Overline's `main` never tries to deploy someone else's site.

## The AGPL and the name

- **Offer the source.** Overline is AGPL-3.0: anyone who plays a deployed copy must be able to get the source of
  **that** copy. The About page links to `NEXT_PUBLIC_REPO_URL`; keep the repository public and push what you deploy
  (deploy from a pushed commit, never from local changes only).
- **Keep the credits**: LibreCorsa and Alp Yalay, the content licences (CC BY), and THIRD_PARTY_NOTICES.md. The
  Credits screen, `/about` and `/terms` carry them.
- **Don't present it as LibreCorsa**: the name and logo are the upstream author's ([TRADEMARK.md](../TRADEMARK.md)).
  Overline's own name, logo and domain only.
- **Paid parts stay separate**: anything paid (Overline Cloud, the SDK) runs in its own service or repository and
  talks to the game over a published interface; the game deployed here works without it ([VISION.md](VISION.md)).

## Before and after a deploy

Before:

- [ ] `npm run typecheck` and the suites you touched (`node scripts/verify/run-verify.mjs <name>`; the whole set with
      `npm run verify`, where those needing LibreCorsa's hosted circuit skip).
- [ ] `npm run build` passes and `npx serve out` plays: title, a race, the Overlord card, the radio.
- [ ] `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_CONTACT_EMAIL` set; `NEXT_PUBLIC_COMMERCIAL=1` if the copy makes money.
- [ ] The commit you deploy is pushed.

After:

- [ ] The site opens on a phone and a laptop; a race starts; the browser console shows no errors beyond missing
      optional content.
- [ ] `/about` links to the right repository; the Credits screen lists the open content you shipped.
- [ ] With Ollama running and `OLLAMA_ORIGINS` set, the radio answers from the AI after the browser's prompt.
- [ ] Share card: paste the address into a chat app and check the title and image.

## Desktop and mobile apps

LibreCorsa's launcher, Android and Apple builds (`launcher/`, `android/`, `apple/`, [apps.md](apps.md)) are set up
for LibreCorsa's own store accounts, package names and release pages. They are not part of an Overline deploy;
packaging Overline as an app is its own job, for later.
