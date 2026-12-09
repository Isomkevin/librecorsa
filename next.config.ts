import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { maskContentKeys } from "./src/lib/content-key-mask";
import { devTestContentRewrites } from "./scripts/lib/dev-test-content";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");

// Other machines on the LAN testing `next dev` (e.g. NEXT_DEV_ORIGINS=192.168.1.196): Next blocks their dev requests otherwise
const devOrigins = (process.env.NEXT_DEV_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);

// A git worktree's node_modules live in the main checkout, outside the folder Turbopack takes as its root: name the
// main checkout here (NEXT_TURBOPACK_ROOT=/path/to/librecorsa) to build or run a worktree with Turbopack
const turbopackRoot = process.env.NEXT_TURBOPACK_ROOT;

// `npm run dev` lists RISE Motordrome, the LC26 and the LC25 (src/lib/hosted-content.ts), which a clone doesn't carry:
// a file of theirs that isn't in public/ is fetched from librecorsa.org, where they are hosted. Only the dev server: a
// static export has no rewrites, and the deployed site serves these from the R2 bucket itself.
const DEV_FETCHED_FOLDERS = ["/tracks/rwanda_official", "/tracks/rwanda_official_short", "/cars/f12026", "/lc26", "/cars/lc25"];
const devFetched: NextConfig["rewrites"] = async () => ({
  beforeFiles: [],
  afterFiles: [],
  // After public/: a contributor's own copy of a file wins
  fallback: [
    ...DEV_FETCHED_FOLDERS.map((dir) => ({ source: `${dir}/:path*`, destination: `https://librecorsa.org${dir}/:path*` })),
    ...(await devTestContentRewrites()),
  ],
});

// The key the hosted models are sealed with (docs/HOSTED-CONTENT.md; CI's secret, or .env.local): the bundle gets it
// masked (src/lib/sealed-content.ts reads it), never as written. Without it the game can't open hosted models
const contentSeal = maskContentKeys(process.env.LIBRECORSA_CONTENT_KEY);

/**
 * Overline: the openly licensed content `npm run fetch-open-content` put in public/ (scripts/site/open-content.json),
 * as public/open-content.json lists it, checked again here: an item is listed only when its files are on disk. Nothing
 * fetched, or nothing listed: the game lists its own content and no more
 */
function openContent(): { cars: string; music: string } {
  try {
    const m = JSON.parse(readFileSync(path.join(process.cwd(), "public/open-content.json"), "utf8")) as { cars?: unknown; music?: unknown };
    const list = JSON.parse(readFileSync(path.join(process.cwd(), "scripts/site/open-content.json"), "utf8")) as {
      items: { id: string; files: string[] }[];
    };
    const onDisk = (id: string) => list.items.find((it) => it.id === id)?.files.every((f) => existsSync(path.join(process.cwd(), "public", f))) ?? false;
    const cars = Array.isArray(m.cars) ? m.cars.filter((id): id is string => typeof id === "string" && onDisk(id)) : [];
    const music = Array.isArray(m.music)
      ? m.music.filter((id): id is string => typeof id === "string" && /^[a-z0-9-]+$/.test(id) && existsSync(path.join(process.cwd(), "public/music", `${id}.mp3`)))
      : [];
    return { cars: cars.join(","), music: music.join(",") };
  } catch {
    return { cars: "", music: "" };
  }
}
const open = openContent();

/** Overline: the ONNX Runtime Web version installed, so local speech recognition fetches the .wasm matching its JS */
function ortVersion(): string {
  try {
    return (JSON.parse(readFileSync(path.join(process.cwd(), "node_modules/onnxruntime-web/package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "";
  }
}

// One three.js for the whole bundle. Webpack looks for a package in every node_modules up the tree, including a
// node_modules inside node_modules, which Node skips: a copied node_modules carrying a link to another checkout's then
// gives the libraries' `three` (takram, postprocessing) a second copy, and their `instanceof WebGLRenderer` fails on the
// game's renderer (the physical sky stopped with "reading 'hasFeature'"). Every `three` request goes to the package
// Node finds from here.
const threeDir = path.dirname(path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("three")));
const oneThree: Record<string, string> = {
  three$: path.join(threeDir, "build/three.module.js"),
  "three/webgpu$": path.join(threeDir, "build/three.webgpu.js"),
  "three/tsl$": path.join(threeDir, "build/three.tsl.js"),
  "three/addons": path.join(threeDir, "examples/jsm"),
  "three/examples/jsm": path.join(threeDir, "examples/jsm"),
  "three/src": path.join(threeDir, "src"),
};

const nextConfig = (phase: string): NextConfig => ({
  reactStrictMode: true,
  // Always set: with a `webpack` config and no `turbopack` one, Next 16 stops a default (Turbopack) `next dev` / `next build`
  turbopack: turbopackRoot ? { root: turbopackRoot } : {},
  ...(devOrigins.length ? { allowedDevOrigins: devOrigins } : {}),
  output: "export",
  env: { LC_CONTENT_SEAL: contentSeal, NEXT_PUBLIC_OPEN_CARS: open.cars, NEXT_PUBLIC_OPEN_MUSIC: open.music, NEXT_PUBLIC_ORT_VERSION: ortVersion() },
  webpack: (config: { resolve: { alias: Record<string, unknown> } }) => {
    config.resolve.alias = { ...config.resolve.alias, ...oneThree };
    return config;
  },
  images: {
    unoptimized: true,
  },
  ...(basePath
    ? {
        basePath,
        assetPrefix: `${basePath}/`,
      }
    : {}),
  // Overline: only with LibreCorsa's content turned on (NEXT_PUBLIC_UPSTREAM_CONTENT=1, src/lib/hosted-content.ts)
  ...(phase === PHASE_DEVELOPMENT_SERVER && process.env.NEXT_PUBLIC_UPSTREAM_CONTENT === "1" ? { rewrites: devFetched } : {}),
});

export default nextConfig;

