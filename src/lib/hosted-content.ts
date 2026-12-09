/**
 * What a copy of the game can list. The repository carries no car and no circuit: every one, RISE Motordrome and the
 * LC26 and LC25 Prototypes among them, lives on librecorsa.org only, in the librecorsa-assets R2 bucket, which
 * `cloudflare/worker.js` serves from the same paths. So a build of a clone lists nothing (its pages say where the game
 * is played), `npm run dev` lists the few below, and the deploy (`.github/workflows/deploy-pages.yml`) sets
 * `NEXT_PUBLIC_HOSTED_CONTENT=1` to list everything. Set it in `.env.local` too if you have the hosted files in
 * `public/` (they are gitignored).
 */
const HOSTED_LISTED = process.env.NEXT_PUBLIC_HOSTED_CONTENT === "1";

/**
 * With `NEXT_PUBLIC_HOSTED_CONTENT=1`, `NEXT_PUBLIC_HOSTED_ALLOW` (car and circuit ids, comma-separated) lists only those
 * of the hosted ones: the App Store build (`apple/build-web.mjs`) names the hosted content cleared for the stores
 */
const HOSTED_ALLOW: ReadonlySet<string> | null = process.env.NEXT_PUBLIC_HOSTED_ALLOW
  ? new Set(process.env.NEXT_PUBLIC_HOSTED_ALLOW.split(",").map((id) => id.trim()).filter(Boolean))
  : null;

/**
 * Whether every hosted file is this build's: on librecorsa.org and in the desktop app. Not in a clone, nor in the App
 * Store build, which lists only the hosted cars and circuits it names: the hosted sounds and tyre art that go beyond a
 * listed car's own files (another modder's engine sound, the Pirelli sidewalls) follow this, not the lists.
 */
export const HOSTED_CONTENT = HOSTED_LISTED && HOSTED_ALLOW === null;

/** The site that serves the hosted cars and circuits */
export const HOSTED_ORIGIN = "https://librecorsa.org";

const hostedListed = (id: string): boolean => HOSTED_LISTED && (HOSTED_ALLOW === null || HOSTED_ALLOW.has(id));

/**
 * The cars in the repository: Overline's own, built by its car generator (scripts/cars/overline); every LibreCorsa car
 * is hosted
 */
export const REPO_CAR_IDS: ReadonlySet<string> = new Set(["overline-or26", "overline-or25", "overline-gt"]);

/** The circuits in the repository: none, every one is hosted */
export const REPO_TRACK_IDS: ReadonlySet<string> = new Set([]);

/**
 * Overline: LibreCorsa's own content (its hosted cars and circuits on librecorsa.org) is opt-in. Off by default, so a
 * build or dev server lists only Overline's own cars and circuits and requests nothing from librecorsa.org; set
 * `NEXT_PUBLIC_UPSTREAM_CONTENT=1` (in `.env.local`) to list LibreCorsa's dev content beside them for comparison.
 */
export const UPSTREAM_CONTENT = process.env.NEXT_PUBLIC_UPSTREAM_CONTENT === "1";
/**
 * What `npm run dev` lists beyond the repository's own when LibreCorsa's content is turned on (`UPSTREAM_CONTENT`):
 * RISE Motordrome, the LC26 and the LC25. The dev server fetches their files from librecorsa.org when they aren't in
 * `public/` (`next.config.ts`, which names their folders). Never in a build, nor in a script (no NODE_ENV of
 * "development").
 */
const DEV_LISTED_IDS: ReadonlySet<string> = new Set(
  process.env.NODE_ENV === "development" && UPSTREAM_CONTENT ? ["rwanda_official_short", "rwanda_official", "lc26", "lc25"] : []
);

/** Whether this copy lists a car */
/**
 * Overline: whether this build is for a commercial release (`NEXT_PUBLIC_COMMERCIAL=1`): then nothing licensed for
 * non-commercial use only is listed (the CC BY-NC-SA models of open-content.json)
 */
export const COMMERCIAL = process.env.NEXT_PUBLIC_COMMERCIAL === "1";
/** The open-content items licensed for non-commercial use only (scripts/site/open-content.json `nonCommercial`) */
export const NON_COMMERCIAL_IDS: ReadonlySet<string> = new Set(["amg-gt3", "bmw-m4-gt3"]);
/**
 * Overline: LibreCorsa's openly licensed cars that `npm run fetch-open-content` put in public/, as next.config.ts found
 * them on disk (NEXT_PUBLIC_OPEN_CARS). Fetched or not, the game works: what isn't here isn't listed
 */
export const OPEN_CAR_IDS: ReadonlySet<string> = new Set(
  (process.env.NEXT_PUBLIC_OPEN_CARS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id && !(COMMERCIAL && NON_COMMERCIAL_IDS.has(id)))
);
/** The soundtrack's tracks fetched (NEXT_PUBLIC_OPEN_MUSIC), or null where every track is hosted (librecorsa.org) */
export const OPEN_MUSIC_IDS: ReadonlySet<string> | null = HOSTED_LISTED ? null : new Set((process.env.NEXT_PUBLIC_OPEN_MUSIC ?? "").split(",").filter(Boolean));
/** Whether a car comes from the open content (not hosted, not the repository's own): it plays with Overline's sounds */
export const openCar = (id: string): boolean => OPEN_CAR_IDS.has(id) && !HOSTED_CONTENT && !REPO_CAR_IDS.has(id);

export const carListed = (id: string): boolean => REPO_CAR_IDS.has(id) || DEV_LISTED_IDS.has(id) || OPEN_CAR_IDS.has(id) || hostedListed(id);

/** Whether this copy lists a circuit */
export const trackListed = (id: string): boolean => REPO_TRACK_IDS.has(id) || DEV_LISTED_IDS.has(id) || hostedListed(id);
