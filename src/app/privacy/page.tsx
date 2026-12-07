import type { Metadata } from "next";
import { LEAD, READ, SiteIntro, SitePage, SiteSection, TEXT_LINK } from "@/components/home/SitePage";
import { CONTACT_EMAIL, PUBLISHER_NAME, SITE_NAME } from "@/lib/site";

// Overline's privacy notice while it is in development, true of a build with no online side configured (no
// NEXT_PUBLIC_ONLINE_API). A build that turns the online side on needs a full policy first (REBRANDING.md).
const DESCRIPTION = `What ${SITE_NAME} keeps, and where.`;

export const metadata: Metadata = {
  title: "Privacy",
  description: DESCRIPTION,
  alternates: { canonical: "/privacy" },
  openGraph: { type: "website", url: "/privacy", siteName: SITE_NAME, title: `Privacy | ${SITE_NAME}`, description: DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary", title: `Privacy | ${SITE_NAME}`, description: DESCRIPTION },
};

export default function PrivacyPage() {
  return (
    <SitePage>
      <SiteIntro title="Privacy">
        <p className={LEAD}>
          {SITE_NAME} is in development by {PUBLISHER_NAME}. This build keeps what you do on your own device; a full policy
          will be published before it offers online services.
        </p>
      </SiteIntro>
      <SiteSection id="device" title="On your device">
        <p className={READ}>
          Your settings, laps, ghosts, setups and career are stored in your browser&apos;s own storage on this device. Clearing
          the site&apos;s data in your browser removes them.
        </p>
      </SiteSection>
      <SiteSection id="online" title="Online">
        <p className={READ}>
          A build without an online side configured sends nothing about you anywhere: there are no accounts, online boards or
          trackers in it. Peer-to-peer rooms connect your browser directly to the other players&apos; when you join one.
        </p>
      </SiteSection>
      <SiteSection id="contact" title="Questions">
        <p className={READ}>
          Email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className={TEXT_LINK}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </SiteSection>
    </SitePage>
  );
}
