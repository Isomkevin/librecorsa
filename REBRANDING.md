# Rebranding status: LibreCorsa → Overline

What the fork has changed, and what is still needed before Overline is **published or hosted for players**. Until then
it is a fork being worked on, which LibreCorsa's [trademark policy](TRADEMARK.md) allows to keep the name in its code.

## Done

- **Name and logo.** `SITE_NAME` and the site identity in [`src/lib/site.ts`](src/lib/site.ts); a new emblem and
  OVER/LINE wordmark in [`src/components/ui/logo/geometry.ts`](src/components/ui/logo/geometry.ts); every icon,
  favicon and logo file in `public/branding/` rebuilt from it (`npm run brand`). The upstream logo files are removed.
- **What players read.** Every user-facing string in all 13 languages, the page titles and the share cards say
  Overline. Credits, press records, model sources and asset notes still say LibreCorsa where they credit LibreCorsa's
  work (RISE Motordrome, the LC26 and LC25, the "LibreCorsa by Alp Yalay" credit line on the loading screen).
- **Trackside banners and the house livery** say OVERLINE (the livery's internal id stays `librecorsa`, so saved
  choices keep working).
- **No money or identity of the upstream author's.** Donation prompts, the tip widget, the supporters list and the
  Supporter code panel are off unless `NEXT_PUBLIC_SUPPORT_URL` is set to Overline's own page. The author's social
  accounts, subreddit, press coverage, Product Hunt badges and code signing link are gone from the pages.
- **About, Support, Press, Terms and Privacy** pages rewritten: who Overline is, what it is built on, and that it is
  not LibreCorsa's.
- **Package name** is `overline`.

## Needed before publishing

| What | Where | Why |
|---|---|---|
| Contact email | `NEXT_PUBLIC_CONTACT_EMAIL` (and `NEXT_PUBLIC_PRESS_EMAIL`) | The default is a reserved, undeliverable `.invalid` address |
| Domain | `NEXT_PUBLIC_SITE_URL` | Canonical URLs, share cards, security.txt and the sitemap default to the reserved placeholder `https://overline.invalid` |
| Repository URL | `NEXT_PUBLIC_REPO_URL`, if the repo is renamed | Defaults to github.com/Isomkevin/librecorsa |
| Terms and privacy policy, reviewed | `src/app/terms`, `src/app/privacy` | The current pages are honest placeholders for a build with no online side |
| Online services | `NEXT_PUBLIC_ONLINE_API` and `cloudflare/` | Boards, accounts and race servers are off; turning them on needs Overline's own servers and a full privacy policy |
| Cars of Overline's own | `src/lib/hosted-content.ts`, `src/lib/cars` | Every car model is hosted on librecorsa.org. A production build of the fork lists **no cars** (the dev server borrows LibreCorsa's LC26 and LC25). Overline needs cars it may ship: openly licensed models, or procedural / generated ones |
| Desktop app | `launcher/` (Go) | Still named LibreCorsa.exe, updates from LibreCorsa's releases, adds itself to Steam as LibreCorsa |
| Android and Apple apps | `android/`, `apple/` | Still `org.librecorsa.app` and LibreCorsa's names and URLs |
| Docs site | `docs-site/`, `DOCS_URL` | Links point to docs.librecorsa.org (engine docs, credited as upstream's) |
| Download page | `src/lib/downloads.ts`, `src/app/download` | Lists LibreCorsa's release files |
| Translations | `src/i18n/messages/*/game.json` (`circuitQuality.generated*`) | The new "Generated circuits" texts are in English in every language |
