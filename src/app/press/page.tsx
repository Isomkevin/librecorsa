import type { Metadata } from "next";
import { LEAD, READ, SiteIntro, SitePage, SiteSection, TEXT_LINK } from "@/components/home/SitePage";
import { withBasePath } from "@/lib/base-path";
import { PRESS_EMAIL, PUBLISHER_NAME, SITE_NAME, UPSTREAM_AUTHOR, UPSTREAM_NAME, UPSTREAM_URL } from "@/lib/site";

// Overline's press page: facts and logos. The coverage LibreCorsa's own press page lists is about LibreCorsa, so it is
// not repeated here (src/lib/press.ts keeps it, unrendered, for merges from upstream).
const DESCRIPTION = `Facts and logos for writing about ${SITE_NAME}.`;

export const metadata: Metadata = {
  title: "Press",
  description: DESCRIPTION,
  alternates: { canonical: "/press" },
  openGraph: { type: "website", url: "/press", siteName: SITE_NAME, title: `Press | ${SITE_NAME}`, description: DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary", title: `Press | ${SITE_NAME}`, description: DESCRIPTION },
};

const LOGOS: { label: string; href: string }[] = [
  { label: "Logo", href: "/branding/overline-logo.svg" },
  { label: "Logo on light", href: "/branding/overline-logo-on-light.svg" },
  { label: "Logo in one colour", href: "/branding/overline-logo-mono.svg" },
  { label: "Emblem", href: "/branding/overline-mark.svg" },
];

export default function PressPage() {
  return (
    <SitePage>
      <SiteIntro title={`${SITE_NAME} press kit`}>
        <p className={LEAD}>
          {SITE_NAME} is an open-source racing simulator that runs in your browser, built around AI rivals, an AI race director
          and circuits generated on demand. It is a {PUBLISHER_NAME} project.
        </p>
      </SiteIntro>
      <SiteSection id="facts" title="Facts">
        <p className={READ}>
          {SITE_NAME} is built on{" "}
          <a href={UPSTREAM_URL} className={TEXT_LINK}>
            {UPSTREAM_NAME}
          </a>{" "}
          by {UPSTREAM_AUTHOR} and runs its 500 Hz vehicle physics. It is not made, approved or sponsored by {UPSTREAM_AUTHOR}.
          For interviews and questions, email{" "}
          <a href={`mailto:${PRESS_EMAIL}`} translate="no" className={TEXT_LINK}>
            {PRESS_EMAIL}
          </a>
          .
        </p>
      </SiteSection>
      <SiteSection id="logos" title="Logos">
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {LOGOS.map((l) => (
            <li key={l.href}>
              <a href={withBasePath(l.href)} download className={TEXT_LINK}>
                {l.label} (SVG)
              </a>
            </li>
          ))}
        </ul>
      </SiteSection>
    </SitePage>
  );
}
