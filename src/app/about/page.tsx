import type { Metadata } from "next";
import Link from "next/link";
import { LEAD, READ, SiteIntro, SitePage, SiteSection, TEXT_LINK } from "@/components/home/SitePage";
import {
  CONTACT_EMAIL,
  DOCS_URL,
  PUBLISHER_NAME,
  REPO_URL,
  SITE_NAME,
  UPSTREAM_AUTHOR,
  UPSTREAM_LICENSE,
  UPSTREAM_NAME,
  UPSTREAM_URL,
} from "@/lib/site";

// What Overline is and where it comes from, as a page that reads the same without running any script.
const DESCRIPTION = `What ${SITE_NAME} is, what it adds, and the project it is built on.`;

export const metadata: Metadata = {
  title: "About",
  description: DESCRIPTION,
  alternates: { canonical: "/about" },
  openGraph: { type: "website", url: "/about", siteName: SITE_NAME, title: `About | ${SITE_NAME}`, description: DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary", title: `About | ${SITE_NAME}`, description: DESCRIPTION },
};

export default function AboutPage() {
  return (
    <SitePage>
      <SiteIntro title={`About ${SITE_NAME}`}>
        <p className={LEAD}>
          {SITE_NAME} is an open-source racing simulator that runs in your browser, built around AI: rivals that learn how
          you drive, a race director that shapes each session, and circuits generated on demand. It is a {PUBLISHER_NAME}{" "}
          project.
        </p>
      </SiteIntro>

      <SiteSection id="upstream" title="Built on LibreCorsa">
        <p className={READ}>
          {SITE_NAME} is a renamed fork of{" "}
          <a href={UPSTREAM_URL} className={TEXT_LINK}>
            {UPSTREAM_NAME}
          </a>{" "}
          by {UPSTREAM_AUTHOR}, whose 500 Hz vehicle physics, AI field, multiplayer and HUDs it runs on. Like {UPSTREAM_NAME}, its
          code is licensed under the {UPSTREAM_LICENSE}. {SITE_NAME} is not made, approved or sponsored by {UPSTREAM_AUTHOR}; the{" "}
          {UPSTREAM_NAME} name and logos belong to him, which is why this fork carries its own.
        </p>
        <p className={READ}>
          The cars and circuits shown on {UPSTREAM_NAME}&apos;s own site are not part of its code and are not shipped here. Their
          makers are credited in the game&apos;s credits wherever their work appears.
        </p>
      </SiteSection>

      <SiteSection id="maker" title="Source and contact">
        <p className={READ}>
          The full source of this build is on{" "}
          <a href={REPO_URL} className={TEXT_LINK}>
            GitHub
          </a>
          . The engine&apos;s{" "}
          <a href={DOCS_URL} className={TEXT_LINK}>
            docs
          </a>{" "}
          explain how the physics and controls work. For questions, email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className={TEXT_LINK}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
        <p className={READ}>
          <Link href="/privacy" className={TEXT_LINK}>
            Privacy
          </Link>
          {" · "}
          <Link href="/terms" className={TEXT_LINK}>
            Terms
          </Link>
        </p>
      </SiteSection>
    </SitePage>
  );
}
