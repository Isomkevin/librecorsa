/**
 * The one source of the Overline logo: the O emblem (full and small), the outlined wordmark, the bars and the
 * lock-up proportions. `LibreCorsaLogo.tsx` draws from it at runtime and `scripts/site/build-brand.ts` writes every file in
 * public/branding and public/favicon.ico from it (`npm run brand`), so no rendition is kept by hand.
 *
 * The hex values below are the mark's own colours and are defined only here. Chalk, volt, void, cyan, crimson and
 * slate are the same values as the `lc-*` tokens in globals.css; the badge, its edge and the two volt gradient stops
 * belong to the emblem alone.
 */

/** The one slant of the logo, in degrees: the emblem's glyphs, the wordmark and the three bars all lean this far */
export const LOGO_SLANT_DEG = 12;

export const LOGO_COLORS = {
  chalk: "#F5F7FA",
  volt: "#CCFF00",
  void: "#08090D",
  cyan: "#00E5FF",
  crimson: "#FF2A3C",
  slate: "#8E96AA",
  badgeTop: "#1A1E2B",
  badgeBottom: "#07080C",
  badgeEdge: "#2C3246",
  voltLight: "#E2FF4D",
  voltDeep: "#A6E000",
} as const;

/** The emblem is drawn in a 128 unit square; the badge fills 6 to 122 and its edge stroke reaches 5 to 123 */
export const EMBLEM_SIZE = 128;
export const EMBLEM_VIEWBOX = "0 0 128 128";
/** The badge and its edge with no margin: favicons and the downloadable emblem */
export const EMBLEM_TIGHT_VIEWBOX = "5 5 118 118";
/** Below this width in CSS px the small emblem takes over (no kerb, no streaks, heavier L and C) */
export const SMALL_EMBLEM_BELOW_PX = 32;

export type GradientId = "badge" | "volt" | "sheen";

export interface LogoGradient {
  id: GradientId;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: readonly { offset: number; color: string; opacity?: number }[];
}

/** A colour, or one of the emblem's gradients */
export type Paint = string | { gradient: GradientId };

export interface LogoLayer {
  d: string;
  fill?: Paint;
  stroke?: Paint;
  strokeWidth?: number;
  strokeOpacity?: number;
  dash?: string;
  /** round line caps */
  round?: boolean;
}

/** Badge layers are drawn as they are; glyph layers inside `GLYPH_TRANSFORM` (the slant) */
export interface EmblemDrawing {
  badge: readonly LogoLayer[];
  glyphs: readonly LogoLayer[];
}

export const EMBLEM_GRADIENTS: readonly LogoGradient[] = [
  {
    id: "badge",
    x1: 12,
    y1: 6,
    x2: 116,
    y2: 122,
    stops: [
      { offset: 0, color: LOGO_COLORS.badgeTop },
      { offset: 1, color: LOGO_COLORS.badgeBottom },
    ],
  },
  {
    id: "volt",
    x1: 30,
    y1: 24,
    x2: 96,
    y2: 102,
    stops: [
      { offset: 0, color: LOGO_COLORS.voltLight },
      { offset: 1, color: LOGO_COLORS.voltDeep },
    ],
  },
  {
    id: "sheen",
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 128,
    stops: [
      { offset: 0, color: "#FFFFFF", opacity: 0.16 },
      { offset: 0.5, color: "#FFFFFF", opacity: 0 },
    ],
  },
];

/** The glyphs lean by the logo's slant about the top edge; the shift keeps them centred on the badge */
export const GLYPH_TRANSFORM = `translate(13 0) skewX(-${LOGO_SLANT_DEG})`;

/** Badge: chamfered top-left and bottom-right, like a number board */
export const BADGE_PATH = "M28 6H110Q122 6 122 18V98L98 122H18Q6 122 6 110V28Z";

/** The O: centre (60, 72), radius 25 */
const O_PATH = "M35 72A25 25 0 1 0 85 72A25 25 0 1 0 35 72Z";
/** The overline: the racing line drawn over the O, the line the whole game is about */
const BAR_PATH = "M26 32H96";
/** The kerb: the O's apex, the quarter facing the bottom right */
const KERB_PATH = "M85 72A25 25 0 0 1 60 97";

const badgeLayers = (edgeWidth: number, accent: LogoLayer): LogoLayer[] => [
  { d: BADGE_PATH, fill: { gradient: "badge" } },
  { d: BADGE_PATH, fill: { gradient: "sheen" } },
  { d: BADGE_PATH, stroke: LOGO_COLORS.badgeEdge, strokeWidth: edgeWidth },
  accent,
];

/**
 * The O emblem: a chalk O (a circuit seen from above) with a volt racing line drawn over it, the typographic overline
 * the name comes from. The O's apex is painted as a red and white kerb and a cyan streak leaves the line's end.
 */
export const EMBLEM: EmblemDrawing = {
  badge: badgeLayers(2, { d: "M101 117.5L117.5 101", stroke: LOGO_COLORS.cyan, strokeWidth: 4, round: true }),
  glyphs: [
    { d: O_PATH, stroke: LOGO_COLORS.chalk, strokeWidth: 13 },
    { d: KERB_PATH, stroke: LOGO_COLORS.crimson, strokeWidth: 13, dash: "5.2 4.2" },
    { d: BAR_PATH, stroke: { gradient: "volt" }, strokeWidth: 12, round: true },
    { d: "M104 32H112", stroke: LOGO_COLORS.cyan, strokeWidth: 4.5, round: true },
    { d: "M100 42H108", stroke: LOGO_COLORS.cyan, strokeOpacity: 0.45, strokeWidth: 3, round: true },
  ],
};

/*
 * The small emblem, for anything under 32 px (favicons, HUD badges): a heavier O and overline, no kerb, no streaks,
 * and 8 units of badge between them so they stay two shapes in one colour.
 */
const O_SMALL_PATH = "M38 76A23 23 0 1 0 84 76A23 23 0 1 0 38 76Z";
const BAR_SMALL_PATH = "M28 30H96";

export const EMBLEM_SMALL: EmblemDrawing = {
  badge: badgeLayers(4, { d: "M99 113.9L113.9 99", stroke: LOGO_COLORS.cyan, strokeWidth: 8, round: true }),
  glyphs: [
    { d: O_SMALL_PATH, stroke: LOGO_COLORS.chalk, strokeWidth: 16 },
    { d: BAR_SMALL_PATH, stroke: { gradient: "volt" }, strokeWidth: 16, round: true },
  ],
};

/**
 * Single-colour emblem: the badge in one colour with the glyphs cut out of it, so it reads on any background and as an
 * alpha-only (monochrome) app icon. The glyph layers are drawn, in order and inside `GLYPH_TRANSFORM`, into the badge's
 * mask: `cut` removes the badge there, `keep` puts it back. The kerb stays as stripes across the O's apex.
 */
export interface MonoLayer {
  d: string;
  op: "cut" | "keep";
  /** stroke width; without it the path is filled */
  strokeWidth?: number;
  dash?: string;
  round?: boolean;
}

export interface MonoEmblem {
  shape: string;
  glyphs: readonly MonoLayer[];
}

export const EMBLEM_MONO: MonoEmblem = {
  shape: BADGE_PATH,
  glyphs: [
    { d: O_PATH, op: "cut", strokeWidth: 13 },
    { d: KERB_PATH, op: "keep", strokeWidth: 13, dash: "5.2 4.2" },
    { d: BAR_PATH, op: "cut", strokeWidth: 12, round: true },
    { d: "M104 32H112", op: "cut", strokeWidth: 4.5, round: true },
    { d: "M100 42H108", op: "cut", strokeWidth: 3, round: true },
  ],
};

export const EMBLEM_MONO_SMALL: MonoEmblem = {
  shape: BADGE_PATH,
  glyphs: [
    { d: O_SMALL_PATH, op: "cut", strokeWidth: 16 },
    { d: BAR_SMALL_PATH, op: "cut", strokeWidth: 16, round: true },
  ],
};

/** Mask colours: black removes, white keeps */
export const MASK_COLORS = { cut: "#000000", keep: "#FFFFFF" } as const;

/*
 * The wordmark, OVER + LINE, outlined from Orbitron at weight 900 with the app's tracking and the logo's slant.
 * The box is one em tall, the baseline where a `line-height: 1` line box puts it, so it sits where the live text sat.
 * The slanted capitals reach `overhang` past `width` at the right; give the box overflow or padding for that.
 */
// <wordmark:generated> by scripts/site/brand/outline-text.py from Orbitron 900, do not edit by hand
export const WORDMARK = {
  /** One em, in font units; the box is one em tall with the baseline where `line-height: 1` puts it */
  em: 1000,
  /** Advance of the letters with their tracking (0.05 em after each, the last one too) */
  width: 6378,
  baseline: 884,
  capHeight: 720,
  /** How far the slanted capitals reach right of the advance box at cap height */
  overhang: 153,
  lead: "M202 884Q161.5 884 132 864Q102.5 844 89.7 810.2Q76.8 776.5 85.5 736L175.6 312Q184.2 271.5 211.4 237.8Q238.5 204 276.5 184Q314.5 164 355 164H779Q819.2 164 848.4 184Q877.5 204 890.9 237.8Q904.2 271.5 895.6 312L805.5 736Q796.8 776.5 769.2 810.2Q741.5 844 703.8 864Q666.1 884 626 884ZM242.2 728H650.2Q650.2 728 650.2 728Q650.2 728 650.2 728L736.9 320Q736.9 320 736.9 320Q736.9 320 736.9 320H328.9Q328.9 320 328.9 320Q328.9 320 328.9 320L242.2 728Q242.2 728 242.2 728Q242.2 728 242.2 728ZM1295 884 1031 164H1211L1401.9 687L1815 164H1994L1424 884ZM1954 884 2107 164H2772L2738.9 320H2230.9L2204.1 446H2613.1L2579.9 602H2170.9L2144.2 728H2652.2L2619 884ZM3327 884 3170.9 635H3373.9L3498.3 831L3487 884ZM2768 884 2920.8 165H3491.8Q3532.3 165 3561.8 185Q3591.3 205 3604.6 239Q3617.9 273 3609.4 313L3569.8 499Q3561.3 539 3533.6 573Q3505.9 607 3467.9 627Q3429.9 647 3389.4 647L2973.2 648L2923 884ZM3006.5 491H3414.5Q3414.5 491 3414.5 491Q3414.5 491 3414.5 491L3450.9 320Q3450.9 320 3450.9 320Q3450.9 320 3450.9 320H3042.9Q3042.9 320 3042.9 320Q3042.9 320 3042.9 320L3006.5 491Q3006.5 491 3006.5 491Q3006.5 491 3006.5 491Z",
  tail: "M3644 884 3797.3 163H3952.3L3832.2 728H4397.2L4364 884ZM4447 884 4600 164H4753L4600 884ZM4736 884 4889 164H5049L5350 644L5452 164H5609L5456 884H5296L4993.5 402L4891 884ZM5620 884 5773 164H6438L6404.9 320H5896.9L5870.1 446H6279.1L6245.9 602H5836.9L5810.2 728H6318.2L6285 884Z",
} as const;
// </wordmark:generated>

export type LogoTone = "on-dark" | "on-light" | "mono";

/** Wordmark colours per tone (mono draws in the current text colour) */
export const WORDMARK_TONES: Record<LogoTone, { lead: string; tail: string }> = {
  "on-dark": { lead: LOGO_COLORS.chalk, tail: LOGO_COLORS.volt },
  "on-light": { lead: LOGO_COLORS.void, tail: LOGO_COLORS.volt },
  mono: { lead: "currentColor", tail: "currentColor" },
};

/** The three bars of the full lock-up, in CSS px at the large size: volt, cyan, crimson, slanted like the rest */
export const BARS = {
  width: 16,
  height: 5,
  gap: 3,
  colors: [LOGO_COLORS.volt, LOGO_COLORS.cyan, LOGO_COLORS.crimson],
} as const;

/** The one tagline */
export const LOGO_TAGLINE = "AI-driven 500 Hz motorsport sim";

/**
 * Lock-up proportions in CSS px, as the component draws them. `compact` is the small size (the one most screens use),
 * `full` the large size at its widest. The exported files are drawn at these proportions.
 */
export const LOCKUP = {
  compact: { mark: 32, word: 18, gap: 10 },
  full: {
    mark: 64,
    word: 41.6,
    gap: 16,
    /** space between the wordmark and the bars row */
    rowGap: 8,
    /** space between the bars and the tagline */
    barsToTagline: 8,
    tagline: { size: 11, tracking: 0.24, lineHeight: 1.5 },
  },
} as const;

/** Clear space round any lock-up: half the emblem's width. Smallest sizes: emblem 16 px, compact lock-up 96 px wide. */
export const CLEAR_SPACE_RATIO = 0.5;
export const MIN_EMBLEM_PX = 16;
export const MIN_COMPACT_WIDTH_PX = 96;
