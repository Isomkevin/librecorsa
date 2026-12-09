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

**Recommended host: Cloudflare Pages.** It serves `out/` as it is, reads the `_headers` file the build writes, and
sits on the same account as the optional online Worker. The repository already deploys there
(`.github/workflows/deploy-overline.yml`, [below](#automatic-deploys-from-github)).

AWS, Azure, GitHub Pages, Netlify, Vercel, a VPS and itch.io can all serve the same `out/` folder. The steps for
each are under [Where to host it](#where-to-host-it). Room codes, lap boards, scheduled races, the live count and
accounts are written for Cloudflare and do not come along with a copy of the files; what still works without them,
and what an AWS or Azure port would replace, is under
[Online features on AWS or Azure](#online-features-on-aws-or-azure).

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

`npm run build` writes one folder, `out/`. Every option below uploads that folder. None of them needs a Node
server in production: Next is configured with `output: "export"`.

| Host | What you upload | Online rooms, boards, races, accounts | Already in this repo |
| --- | --- | --- | --- |
| **Cloudflare Pages** | `out/` | Add the Worker later, same account | Yes: `deploy-overline.yml` |
| **Cloudflare Worker** | `out/` plus D1 and R2 | Yes, the code in `cloudflare/` | The Worker is LibreCorsa's; rename it before using it (see [the online side](#the-online-side-optional)) |
| **GitHub Pages** | `out/` | No | Settings steps below; no workflow checked in for Pages |
| **Netlify** | `out/` | No | No |
| **Vercel** | `out/` | No | No |
| **Your own server** | `out/` | No | Nginx and Caddy samples below |
| **itch.io** | a zip of `out/` | No | No |
| **AWS** (S3 + CloudFront) | `out/` | No, until the API is ported | No |
| **Azure** (Static Web Apps, or Blob + CDN) | `out/` | No, until the API is ported | No |

Single-player, the AI field, the race engineer, ghost clones, the Overlord and peer-to-peer rooms (the public PeerJS
broker, or a manual WebRTC offer and answer) work on every row. Leaderboards in that copy stay in the browser.

### What every host has to get right

The export writes `play.html`, `about.html` and so on, with no `trailingSlash`. Players open `/play`. The host must
answer `/play` with `play.html`. Cloudflare Pages, GitHub Pages, Netlify and Vercel do that themselves. S3, Azure
Blob and a plain Nginx do not, until you add the rewrite below.

Serve these types, or the models, GPU textures and the install manifest fail quietly:

| Extension | Content-Type |
| --- | --- |
| `.glb` | `model/gltf-binary` |
| `.ktx2` | `image/ktx2` |
| `.webmanifest` | `application/manifest+json` |
| `.mp3` | `audio/mpeg` |
| `.ogg` | `audio/ogg` |

Cache `/_next/static/` for a year (`Cache-Control: public, max-age=31536000, immutable`). Those names change when
the file changes. Cache HTML for a few minutes so a new deploy shows up. `out/_headers` is read by Cloudflare Pages
and by Netlify. Every other host ignores it, so set the cache rule in that host's own config.

Use HTTPS. The service worker (`public/sw.js`, copied into `out/`) only registers on a secure origin. After the
first visit the game keeps the build it downloaded and plays with no network.

Build with `NEXT_PUBLIC_SITE_URL` set to the final `https://` address, then upload again. A build made for one
domain keeps that address in its canonical links and share cards.

Do not set `NEXT_PUBLIC_HOSTED_CONTENT` or `NEXT_PUBLIC_UPSTREAM_CONTENT`. Those switches list LibreCorsa's sealed
cars and circuits, which this build does not have and must not serve.

### Cloudflare Pages (recommended)

One-time setup:

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com). Workers & Pages → **Create** → **Pages** →
   **Direct Upload**. (Connecting the Git repository and letting Cloudflare run the build skips
   `fetch-open-content`. Use the workflow [below](#automatic-deploys-from-github) when the build should run on
   GitHub.)
2. Name the project, for example `overline`. The first address is `https://overline.pages.dev`.
3. From the repository root, after the build in [In one minute](#in-one-minute):

   ```sh
   npx wrangler login
   npx wrangler pages deploy out --project-name overline
   ```

   `wrangler pages deploy` uploads `out/` and prints the deployment URL. Dragging the contents of `out/` onto the
   Pages "upload assets" page does the same thing.
4. Open `https://overline.pages.dev/play` and start a race. Then open `/about` and confirm the repository link.
5. Custom domain: the project → **Custom domains** → **Set up a custom domain** → `overline.example`. If the DNS
   zone is on this same Cloudflare account, Pages writes the record. If the DNS is elsewhere, add the CNAME it
   shows (name `overline` or `@` as the screen says, target the `*.pages.dev` host).
6. Wait until the certificate says active, rebuild with `NEXT_PUBLIC_SITE_URL=https://overline.example`, and deploy
   that `out/` again.

Limits that matter here: 20,000 files and 25 MiB a file. This build is under both. Pages applies `out/_headers`,
including the year-long cache on `/_next/static/`.

Each later release is the same build, then the same `wrangler pages deploy` command. Pages keeps previous
deployments; the project → **Deployments** can roll back to one of them.

### GitHub Pages

The site is served from the repository, at `https://<user>.github.io/<repo>/` unless you attach a domain.

1. Build for a project site (the repository name is the path). For this repository that path is `/librecorsa`:

   ```sh
   NEXT_PUBLIC_BASE_PATH=/librecorsa \
   NEXT_PUBLIC_SITE_URL=https://<user>.github.io/librecorsa \
   NEXT_PUBLIC_CONTACT_EMAIL=you@your.domain \
   npm run build
   ```

   With a custom domain at the root (`https://overline.example`), leave `NEXT_PUBLIC_BASE_PATH` empty and set
   `NEXT_PUBLIC_SITE_URL` to that domain.
2. Add an empty file so Pages does not run Jekyll (Jekyll skips `_next`):

   ```sh
   touch out/.nojekyll
   ```

   On Windows PowerShell: `New-Item -ItemType File out/.nojekyll`.
3. Repository → **Settings** → **Pages** → **Build and deployment** → Source: **GitHub Actions**.
4. Add a workflow that uploads `out/` with `actions/upload-pages-artifact` and deploys it with
   `actions/deploy-pages` on a push to `main`. The workflow needs:

   ```yaml
   permissions:
     contents: read
     pages: write
     id-token: write
   ```

   There is no Pages workflow in this repository today. `deploy-overline.yml` deploys to Cloudflare Pages only.
5. Custom domain: Settings → Pages → **Custom domain**, and a CNAME at your DNS host pointing at
   `<user>.github.io`. For an apex domain, use the A records GitHub shows on that screen. Put the domain in a
   `CNAME` file inside `out/` as well if you deploy by copying files rather than by an action that sets the domain.
6. Open `https://<user>.github.io/librecorsa/play`. Pages serves `play.html` for `/play`.

`_headers` is ignored. GitHub caches responses for about 10 minutes, so a new deploy can take that long to show.
Repeat visits re-download more than they would on Cloudflare.

### Netlify

1. Build `out/` with `NEXT_PUBLIC_SITE_URL` set to the Netlify address you will use
   (`https://<name>.netlify.app`, or your domain).
2. Either drag the contents of `out/` onto [app.netlify.com/drop](https://app.netlify.com/drop), or
   **Add new site** → **Import an existing project**, with:
   - Build command: `npm run fetch-open-content; npm run build`
   - Publish directory: `out`
   - Node 24 (Site configuration → Build & deploy → Environment → `NODE_VERSION` = `24`)
   - The variables from [Settings for a public copy](#settings-for-a-public-copy) under Site configuration →
     Environment variables. `fetch-open-content` is allowed to fail; the build still produces a playable site.
3. Site configuration → Domain management → **Add a domain**, and add the DNS record Netlify shows.
4. Rebuild once the final domain is known so `NEXT_PUBLIC_SITE_URL` matches it.
5. Open `/play`. Netlify serves `play.html` for that path and honours `_headers`.

Deploys → a previous deploy → **Publish deploy** rolls back.

### Vercel

1. [vercel.com/new](https://vercel.com/new) → import the Git repository.
2. Framework preset **Next.js**. The project's `output: "export"` makes the deployment static.
3. Override the build command to `npm run fetch-open-content; npm run build` and the output directory to `out`.
   Install command: `npm ci`. Node.js version: 24.
4. Add the variables from [Settings for a public copy](#settings-for-a-public-copy) in the project's environment
   settings, for Production.
5. Deploy. Vercel assigns `https://<project>.vercel.app`.
6. Settings → Domains → add `overline.example` and the DNS record it shows. Change `NEXT_PUBLIC_SITE_URL` to that
   domain and redeploy.
7. Open `/play`.

Vercel ignores `_headers`. Set the long cache for `/_next/static/` under Settings → Caches, or leave the platform
default. Rollback is Deployments → the previous deployment → **Promote**.

### Your own server (Nginx, Caddy, any VPS)

Any machine that can serve files over HTTPS can host the game. A small VPS is enough; the physics never runs on it.

1. Build `out/` on your machine with `NEXT_PUBLIC_SITE_URL=https://overline.example`.
2. Copy the folder to the server, for example `/var/www/overline/out`. `scp -r out user@server:/var/www/overline/out`
   or `rsync -a --delete out/ user@server:/var/www/overline/out/`.
3. Install Nginx or Caddy. Point it at that folder with the config below.
4. Open port 443. With Nginx, obtain a certificate (`certbot --nginx -d overline.example`) or put the server behind
   Cloudflare's proxy. Caddy obtains the certificate itself when the DNS for `overline.example` points at the machine.
5. Open `https://overline.example/play`.

Nginx. `try_files` is what turns `/play` into `play.html`.

```nginx
server {
  listen 443 ssl;
  server_name overline.example;
  root /var/www/overline/out;
  types { model/gltf-binary glb; image/ktx2 ktx2; application/manifest+json webmanifest; }
  include mime.types;
  location /_next/static/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
  location / { try_files $uri $uri.html $uri/ =404; }
}
```

Caddy, in the `Caddyfile`:

```caddy
overline.example {
  root * /var/www/overline/out
  encode gzip
  header /_next/static/* Cache-Control "public, max-age=31536000, immutable"
  @html path *.html /
  header @html Cache-Control "public, max-age=300"
  try_files {path} {path}.html {path}/index.html
  file_server
}
```

A later release is another `rsync` of `out/`. Players who already have the service worker pick up the new build on
the next visit.

### itch.io (as an HTML5 game)

1. Build with an empty `NEXT_PUBLIC_BASE_PATH`. Set `NEXT_PUBLIC_SITE_URL` after the first upload, once you know the
   address (step 5).
2. Zip the **contents** of `out/`, not the folder. The zip's top level must contain `index.html`.
3. Create a project → kind **HTML** → upload the zip → tick **This file will be played in the browser**.
4. Set the viewport to the largest size itch.io offers, and fullscreen if you want the game to fill the frame.
5. Open the running game, and in the browser's developer tools read the frame's address. It is an `itch.zone` host,
   different from the page's `itch.io` address. Rebuild with `NEXT_PUBLIC_SITE_URL` set to that `https://…itch.zone`
   origin if you care about canonical links, and set `OLLAMA_ORIGINS` to that same origin for the local AI.
6. Upload the new zip to publish again.

### Amazon Web Services (S3 + CloudFront)

S3 stores the files. CloudFront serves them over HTTPS, on a domain you choose, and applies the `/play` →
`play.html` rewrite that S3's website endpoint does not do. Use both. The S3 website endpoint is the wrong place to
send players: it has no custom certificate for your domain, and the service worker wants HTTPS on that domain.

You need an AWS account, the AWS CLI (`aws configure` with an access key that can manage S3 and CloudFront in this
account), and a DNS host for the domain. Names below use `overline-site` and `overline.example`; the bucket name
has to be globally unique, so add a suffix.

**1. Build**

```sh
NEXT_PUBLIC_SITE_URL=https://overline.example \
NEXT_PUBLIC_CONTACT_EMAIL=you@your.domain \
npm run build
```

**2. Create the bucket**

```sh
aws s3api create-bucket --bucket overline-site --region us-east-1
aws s3api put-public-access-block --bucket overline-site \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

Leave the bucket private. CloudFront reads it. Do not turn on S3 static website hosting; that forces a public
bucket and still will not map `/play` to `play.html`.

**3. Upload `out/`, with cache and types**

The CLI guesses types for `.html`, `.js`, `.css`, `.mp3` and `.ogg`. It does not know `.glb`, `.ktx2` or
`.webmanifest`, so those three are uploaded again with an explicit type. HTML stays on a short cache. Files under
`_next/static/` are uploaded again with a year-long cache.

```sh
aws s3 sync out "s3://overline-site" --delete --cache-control "public, max-age=300"

aws s3 sync "out/_next/static" "s3://overline-site/_next/static" --delete \
  --cache-control "public, max-age=31536000, immutable"

aws s3 cp out "s3://overline-site" --recursive --exclude "*" --include "*.glb" \
  --content-type "model/gltf-binary" --cache-control "public, max-age=300"
aws s3 cp out "s3://overline-site" --recursive --exclude "*" --include "*.ktx2" \
  --content-type "image/ktx2" --cache-control "public, max-age=300"
aws s3 cp out "s3://overline-site" --recursive --exclude "*" --include "*.webmanifest" \
  --content-type "application/manifest+json" --cache-control "public, max-age=300"
```

If a `.glb` or `.ktx2` also lives under `_next/static/` (it does not, in this build), give that copy the long
cache instead. Check with `aws s3 ls s3://overline-site --recursive`.

**4. Rewrite extensionless paths**

CloudFront → **Functions** → **Create function** → name `overline-html` → publish this code, then publish the
function:

```js
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.endsWith("/")) {
    request.uri += "index.html";
  } else if (!uri.includes(".")) {
    request.uri += ".html";
  }
  return request;
}
```

**5. Certificate**

Certificate Manager, region **US East (N. Virginia)**. CloudFront only sees certificates from that region.
Request a public certificate for `overline.example` (and `www.overline.example` if you want it). Validate by the
DNS record it shows. Wait until the status is Issued.

**6. Distribution**

CloudFront → **Create distribution**:

- Origin domain: `overline-site.s3.us-east-1.amazonaws.com` (the REST endpoint, not the website endpoint).
- Origin access: **Origin access control settings** → create an OAC that signs requests. When you save, CloudFront
  offers a bucket policy. Apply it. Without that policy the origin returns 403.
- Viewer protocol policy: **Redirect HTTP to HTTPS**.
- Alternate domain name (CNAME): `overline.example`.
- Custom SSL certificate: the certificate from step 5.
- Default root object: `index.html`.
- On the default behavior, associate the function from step 4 as a **Viewer request**.

Create the distribution and wait until it is deployed. Copy the `d….cloudfront.net` domain.

**7. DNS**

At the domain's DNS host, add an alias (Route 53) or a CNAME (anywhere else) from `overline.example` to the
`d….cloudfront.net` domain. An apex domain on a DNS host that has no alias record needs Route 53, or Cloudflare's
CNAME flattening, in front of CloudFront.

**8. Check, then invalidate on every later upload**

Open `https://overline.example/play` and start a race. In the browser's network panel, a car `.glb` should be
`model/gltf-binary` and a file under `/_next/static/` should say `immutable`.

After every later `aws s3 sync`, drop the cached HTML:

```sh
aws cloudfront create-invalidation --distribution-id E1234567890 --paths "/*"
```

The distribution id is on the distribution's list. `/*` is cheap at this build's size. The hashed files under
`/_next/static/` would have been safe to keep; the HTML would not.

To automate this, a GitHub Actions job can run the same `aws s3 sync` commands with `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` stored as repository secrets, then the invalidation. This repository does not include that
workflow. `deploy-overline.yml` talks to Cloudflare only.

### Microsoft Azure (Static Web Apps, or Blob Storage + CDN)

Two ways. **Static Web Apps** is the one to use: managed HTTPS, a custom domain, and a config file for types and
headers. **Blob Storage plus a CDN** is the piece-by-piece version, closer to the AWS layout, when the files must
live in a storage account you already operate.

#### Static Web Apps

You need the Azure CLI (`az login`) and a resource group.

**1. Build** with `NEXT_PUBLIC_SITE_URL` set to the address you will actually use. The first deploy also gets a
`*.azurestaticapps.net` hostname; you can deploy once, read that hostname, rebuild, and deploy again.

**2. Write `out/staticwebapp.config.json`** before uploading. Static Web Apps ignores Cloudflare's `_headers`.
This file is the replacement. It is not in the repository because Cloudflare, Netlify and S3 do not read it.

```json
{
  "mimeTypes": {
    ".glb": "model/gltf-binary",
    ".ktx2": "image/ktx2",
    ".webmanifest": "application/manifest+json",
    ".ogg": "audio/ogg"
  },
  "routes": [
    {
      "route": "/_next/static/*",
      "headers": { "Cache-Control": "public, max-age=31536000, immutable" }
    }
  ],
  "globalHeaders": {
    "Cache-Control": "public, max-age=300"
  }
}
```

`/_next/static/*` is matched first, so those files keep the year-long cache. Other paths get the short one.

**3. Create the app** on the Free SKU. Static Web Apps accepts a fixed set of regions; `eastus2` is one of them.
If the CLI rejects the region, use the region it lists.

```sh
az group create --name overline-rg --location eastus2
az staticwebapp create --name overline --resource-group overline-rg --location eastus2 --sku Free
```

**4. Deploy the folder** with the deployment token:

```sh
token=$(az staticwebapp secrets list --name overline --resource-group overline-rg --query "properties.apiKey" -o tsv)
npx @azure/static-web-apps-cli deploy ./out --deployment-token "$token" --env production
```

The command prints `https://<name>.azurestaticapps.net`.

**5. Custom domain.** Portal → the Static Web App → **Custom domains** → add `overline.example` and the CNAME (or
the TXT validation plus an alias) it shows. The managed certificate is included. Then rebuild with
`NEXT_PUBLIC_SITE_URL=https://overline.example` and run the deploy command again.

**6. Check** `https://overline.example/play`. A missing `.html` rewrite shows a 404 for `/play` and a 200 for
`/play.html`. Static Web Apps serves an existing `play.html` for `/play`. If it does not, add a navigation fallback
only as a last resort: that fallback is for single-page apps and would send unknown API paths to `index.html`.

A later release is a new build, the same `staticwebapp.config.json` copied into `out/`, and the same deploy
command. The portal's **Environments** list can swap back to the previous production deployment.

To run the deploy from GitHub, store the token as a secret and run the `swa deploy` command in a job. There is no
Azure workflow in this repository.

#### Blob Storage and Azure CDN

Use this when you want the files in a storage account rather than in Static Web Apps.

1. Create a storage account and a container named `$web` (the static-website container).
2. Upload `out/` with `az storage blob upload-batch`. Set content types for the three extensions the guesser
   misses:

   ```sh
   az storage blob upload-batch --account-name overlinestorage -s out -d '$web' --overwrite
   az storage blob upload-batch --account-name overlinestorage -s out -d '$web' --overwrite \
     --pattern "*.glb" --content-type "model/gltf-binary"
   az storage blob upload-batch --account-name overlinestorage -s out -d '$web' --overwrite \
     --pattern "*.ktx2" --content-type "image/ktx2"
   az storage blob upload-batch --account-name overlinestorage -s out -d '$web' --overwrite \
     --pattern "*.webmanifest" --content-type "application/manifest+json"
   ```

3. Turn on static website hosting, index document `index.html`, error document `404.html`.
4. Put Azure Front Door or Azure CDN in front of the `$web` endpoint. Attach a certificate for
   `overline.example`. Add a rule that rewrites a path with no extension to the same path plus `.html`, so `/play`
   loads `play.html`. Add a rule that sets `Cache-Control: public, max-age=31536000, immutable` on
   `/_next/static/*`.
5. Point DNS at the Front Door hostname. Purge the CDN after every upload.

The `$web` hostname itself (`https://overlinestorage.z13.web.core.windows.net`) is HTTPS and will run the game.
It will 404 on `/play` until the CDN rewrite exists, and it is a poor permanent address because
`NEXT_PUBLIC_SITE_URL` would be that blob host.

## Online features on AWS or Azure

Copying `out/` to S3 or to Azure does not copy the online side. That code is `cloudflare/worker.js` and
`cloudflare/api/`, and it calls Cloudflare services by name: a Durable Object per room, per race and for the live
count; D1 for lap boards, usage and accounts; R2 for ghosts and for files that do not fit the static upload.
`GET /api/config` is how the game discovers which of those are on. Nothing in this repository speaks to API
Gateway, Lambda, DynamoDB, Azure Functions, Cosmos DB or Blob Storage.

Leave `NEXT_PUBLIC_ONLINE_API` unset on AWS and Azure. The game then never calls `/api`. Players still get
single-player, the local AI, and multiplayer rooms paired by the public PeerJS broker.

A port is a new backend that implements the same `/api` routes, then a build with `NEXT_PUBLIC_ONLINE_API` set to
that backend's URL. The client already treats each feature as optional, so you can port one and leave the others
off. The pieces and the services that match them:

| Piece in `cloudflare/` | What players get | AWS equivalent | Azure equivalent |
| --- | --- | --- | --- |
| Static files in `out/` | The game | S3 + CloudFront, as above | Static Web Apps, or Blob + CDN |
| `api/room.ts` | Room codes, and TURN credentials for players who cannot connect directly | API Gateway WebSockets plus a store for the room, or one small always-on service. TURN is a separate relay (coturn or a hosted TURN), because the Cloudflare TURN secrets are not reusable | Azure Web PubSub, or Container Apps. TURN, same as on AWS |
| `api/board.ts` | Leaderboards and the weekly challenge | DynamoDB or Postgres for the rows; S3 for the ghost files | Azure SQL or Cosmos DB; Blob Storage for ghosts |
| `api/race.ts` | Scheduled open races | The same kind of stateful WebSocket home as rooms. One instance owns a race for as long as it runs | Web PubSub or Container Apps, one owner per race |
| `api/presence.ts` | "LIVE · N driving now" | A counter fed by the WebSocket connections | The same |
| `api/usage.ts`, `api/stats.ts` | Anonymous usage and `/stats` | A table, plus EventBridge on a schedule to add the rows up | A table, plus a timer-triggered Function |
| `api/accounts/` | Discord, Google, Steam, passkeys, cloud saves, desktop link codes | The same database as the boards, object storage for cloud ghosts, and the OAuth apps registered with **your** domain as the redirect | The same, on Azure SQL or Cosmos DB and Blob Storage |

Durable Objects are the part with no drop-in replacement. Each room and each race is one live object that sleeps
when idle and wakes on the next message. A function that starts per request, with no sticky owner, will split one
room across two executions. Whatever you run on AWS or Azure has to keep that "one owner per room, one owner per
race" property for as long as people are in it.

Until that port exists, Cloudflare is where those features run. The steps to turn them on for a renamed Overline
Worker are [the online side](#the-online-side-optional) and
[SELF-HOSTING.md](SELF-HOSTING.md#deploying-on-your-own-cloudflare-account). Costs for a small community are
described in [cloudflare/README.md](../cloudflare/README.md#what-it-costs).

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

- [ ] The site opens on a phone and a laptop; `/play` loads the game (not a 404, and not only `/play.html`); a
      race starts; the browser console shows no errors beyond missing optional content.
- [ ] A downloaded `.glb` is `model/gltf-binary`. On S3 or Blob Storage this is the check that the second upload
      set the type.
- [ ] `/about` links to the right repository; the Credits screen lists the open content you shipped.
- [ ] With Ollama running and `OLLAMA_ORIGINS` set, the radio answers from the AI after the browser's prompt.
- [ ] Share card: paste the address into a chat app and check the title and image.

## Desktop and mobile apps

LibreCorsa's launcher, Android and Apple builds (`launcher/`, `android/`, `apple/`, [apps.md](apps.md)) are set up
for LibreCorsa's own store accounts, package names and release pages. They are not part of an Overline deploy;
packaging Overline as an app is its own job, for later.
