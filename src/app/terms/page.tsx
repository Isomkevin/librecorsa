import type { Metadata } from "next";
import { LEAD, READ, SiteIntro, SitePage, SiteSection, TEXT_LINK } from "@/components/home/SitePage";
import { CONTACT_EMAIL, PUBLISHER_NAME, REPO_URL, SITE_NAME, TAKEDOWN_URL, UPSTREAM_AUTHOR, UPSTREAM_LICENSE, UPSTREAM_NAME } from "@/lib/site";

// Overline's terms while it is in development. Before Overline runs online services for the public (boards, races,
// accounts), these need replacing with terms its publisher has had reviewed (REBRANDING.md).
const DESCRIPTION = `Terms for using ${SITE_NAME}.`;

export const metadata: Metadata = {
  title: "Terms",
  description: DESCRIPTION,
  alternates: { canonical: "/terms" },
  openGraph: { type: "website", url: "/terms", siteName: SITE_NAME, title: `Terms | ${SITE_NAME}`, description: DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary", title: `Terms | ${SITE_NAME}`, description: DESCRIPTION },
};

export default function TermsPage() {
  return (
    <SitePage>
      <SiteIntro title="Terms">
        <p className={LEAD}>
          {SITE_NAME} is in development by {PUBLISHER_NAME}. These are its working terms; full terms will be published before
          it offers online services to the public.
        </p>
      </SiteIntro>
      <SiteSection id="licence" title="Licence">
        <p className={READ}>
          {SITE_NAME}&apos;s code is free software under the {UPSTREAM_LICENSE}: you may use, change and share it under that
          licence, and anyone who runs a changed version for others to use over a network must offer them its source. The
          source of this build is on{" "}
          <a href={REPO_URL} className={TEXT_LINK}>
            GitHub
          </a>
          . It is a fork of {UPSTREAM_NAME} by {UPSTREAM_AUTHOR}; the {UPSTREAM_NAME} name and logos are his trademarks and are
          not licensed to {SITE_NAME}. Third-party assets keep their own licences, listed in the game&apos;s credits.
        </p>
      </SiteSection>
      <SiteSection id="warranty" title="No warranty">
        <p className={READ}>
          {SITE_NAME} is provided as is, with no warranty of any kind, as the licence sets out.
        </p>
      </SiteSection>
      <SiteSection id="contact" title="Contact and takedowns">
        <p className={READ}>
          If your work appears here without the right credit or licence,{" "}
          <a href={TAKEDOWN_URL} className={TEXT_LINK}>
            open an issue
          </a>{" "}
          or email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className={TEXT_LINK}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </SiteSection>
    </SitePage>
  );
}
