/**
 * Who this game is. Overline is a Dungeon & Games project, a renamed fork of LibreCorsa by Alp Yalay (AGPL-3.0-or-later;
 * see TRADEMARK.md for why the fork carries its own name and logo). Anything that can differ per deployment comes from
 * NEXT_PUBLIC_* variables, so a local build and a hosted one share this file.
 */

/** Public address of the hosted game, for canonical URLs, the sitemap and share cards */
/** Set NEXT_PUBLIC_SITE_URL to Overline's domain before publishing; the default is a reserved, unreachable placeholder */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://overline.invalid").replace(/\/+$/, "");

export const SITE_NAME = "Overline";
/** The umbrella project Overline belongs to */
export const PUBLISHER_NAME = "Dungeon & Games";
export const SITE_TITLE = "Overline: an AI-driven racing simulator in your browser";
export const SITE_DESCRIPTION =
  "Open-source sim racing in your browser, with 500 Hz physics, AI rivals that learn, and circuits generated on demand. Nothing to install.";
export const REPO_URL = (process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/Isomkevin/librecorsa").replace(/\/+$/, "");

/** The project Overline is built on, credited wherever the game says where it comes from */
export const UPSTREAM_NAME = "LibreCorsa";
export const UPSTREAM_AUTHOR = "Alp Yalay";
export const UPSTREAM_URL = "https://github.com/librecorsa/librecorsa";
export const UPSTREAM_LICENSE = "AGPL-3.0-or-later";

/** Where a rights holder asks for an asset to be credited, corrected or removed */
export const TAKEDOWN_URL = `${REPO_URL}/issues/new`;
/**
 * Voluntary tips. Empty (the default) turns every donation prompt off: the fork takes no money through the upstream
 * author's page, so a deployment that wants tips sets NEXT_PUBLIC_SUPPORT_URL to its own
 */
export const SUPPORT_URL = process.env.NEXT_PUBLIC_SUPPORT_URL || "";
export const SUPPORT_MONTHLY_URL = process.env.NEXT_PUBLIC_SUPPORT_MONTHLY_URL || SUPPORT_URL;
/** Whether this build asks for donations at all */
export const DONATIONS_ENABLED = SUPPORT_URL !== "";
/**
 * Where to write: privacy requests, mods and press. Set NEXT_PUBLIC_CONTACT_EMAIL before publishing; the default is a
 * reserved, undeliverable address so nothing goes to the upstream author by mistake
 */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "contact@overline.invalid";
export const PRESS_EMAIL = process.env.NEXT_PUBLIC_PRESS_EMAIL || CONTACT_EMAIL;
/** The game's community link and its label; empty hides it */
export const SUBREDDIT_URL = process.env.NEXT_PUBLIC_COMMUNITY_URL || "";
export const SUBREDDIT_NAME = process.env.NEXT_PUBLIC_COMMUNITY_NAME || "";
/** Engine docs: Overline runs LibreCorsa's engine, so its porting guides, controls and physics notes still apply */
export const DOCS_URL = process.env.NEXT_PUBLIC_DOCS_URL || "https://docs.librecorsa.org";
/** The docs pages players look for most (docs-site/pages.mjs slugs), linked from the home page */
export const DOCS_FAQ_URL = `${DOCS_URL}/faq/`;
export const DOCS_CONTROLS_URL = `${DOCS_URL}/playing/controls/`;
/** Private vulnerability reports (SECURITY.md, /.well-known/security.txt) */
export const SECURITY_REPORT_URL = `${REPO_URL}/security/advisories/new`;
/**
 * A GitHub issue reporting a board lap (.github/ISSUE_TEMPLATE/lap-report.yml), titled "[Lap Issue] driver · circuit ·
 * car · time" with the lap's details filled in
 */
export function lapReportUrl(lap: { driver: string; circuit: string; car: string; lapTime: string; lapId: string }): string {
  const what = `${lap.circuit} · ${lap.car} · ${lap.lapTime}`;
  const q = new URLSearchParams({
    template: "lap-report.yml",
    title: `[Lap Issue] ${lap.driver} · ${what}`,
    driver: lap.driver,
    lap: what,
    "lap-id": lap.lapId,
  });
  return `${REPO_URL}/issues/new?${q.toString()}`;
}
/** The publisher's accounts, where the game is posted about; they link back to the site */
export const AUTHOR_LINKS: readonly { label: string; href: string }[] = [{ label: "GitHub", href: "https://github.com/Isomkevin" }];
/**
 * Every account of mine, for search engines only (the schema.org data in the root layout): tying them to the site
 * tells search which site is the publisher's. The pages themselves link AUTHOR_LINKS alone
 */
export const AUTHOR_PROFILES: readonly string[] = AUTHOR_LINKS.map(({ href }) => href);
