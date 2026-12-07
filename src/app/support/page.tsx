import type { Metadata } from "next";
import Link from "next/link";
import { READ, SitePage, SiteSection, TEXT_LINK } from "@/components/home/SitePage";
import { SupportButton } from "@/components/SupportButton";
import { DonateButton, ModderName, ModderPicture, MonthlyButton, OutsideStore, PlayLink } from "@/components/support/support-parts";
import { CONTACT_EMAIL, DONATIONS_ENABLED, SITE_NAME, UPSTREAM_AUTHOR, UPSTREAM_NAME, UPSTREAM_URL } from "@/lib/site";
import { supportModders, worksLine, type ModderRole, type SupportModder } from "@/lib/support-page";

// Where the title menu's and the home page's Donate lead: who Overline is built on, then the modders whose circuits and
// cars the game uses, each with their own donation link
const DESCRIPTION = "Support the people Overline is built on: LibreCorsa's author and the modders who made its circuits and cars.";

/** The upstream author's own tip page, credited like any modder's */
const UPSTREAM_SUPPORT_URL = "https://buymeacoffee.com/alpyalayg";

export const metadata: Metadata = {
  title: "Support",
  description: DESCRIPTION,
  alternates: { canonical: "/support" },
  openGraph: { type: "website", url: "/support", siteName: SITE_NAME, title: `Support | ${SITE_NAME}`, description: DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary", title: `Support | ${SITE_NAME}`, description: DESCRIPTION },
};

const GROUPS: { role: ModderRole; title: string }[] = [
  { role: "circuits", title: "Circuits" },
  { role: "cars", title: "Cars" },
  { role: "parts", title: "Tyres, physics and sound" },
];

/** One modder: a small picture of their work, their name, what they made, and their donation button */
function ModderRow({ m }: { m: SupportModder }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t border-lc-line py-3 last:border-b max-sm:grid-cols-[auto_minmax(0,1fr)]">
      <ModderPicture src={m.picture} icon={m.partIcon} className="aspect-video w-24 shrink-0 rounded-lc-nub phone:w-20" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <ModderName name={m.name} url={m.url} support={m.support} className={`self-start ${TEXT_LINK}`} />
        <span className="lc-hint text-[13px]">{worksLine(m.works, 4)}</span>
      </span>
      <SupportButton support={m.support} maker={m.name} variant="secondary" className="max-sm:col-start-2 max-sm:justify-self-start" />
    </li>
  );
}

export default function SupportPage() {
  const modders = supportModders();
  return (
    <SitePage action={<PlayLink />}>
      <article className="flex max-w-[68ch] flex-col gap-5">
        <h1 className="lc-h1 text-balance">Thanks for driving</h1>
        <p className={READ}>
          {SITE_NAME} takes no donations{DONATIONS_ENABLED ? " beyond the buttons on this page" : ""}. It is built on{" "}
          <a href={UPSTREAM_URL} className={TEXT_LINK}>
            {UPSTREAM_NAME}
          </a>{" "}
          by {UPSTREAM_AUTHOR}, and on the work of the modders below. If you enjoy the driving, support them directly:{" "}
          <a href={UPSTREAM_SUPPORT_URL} className={TEXT_LINK}>
            {UPSTREAM_AUTHOR}&apos;s tip page
          </a>
          , and each modder&apos;s own page.
        </p>
        <OutsideStore>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3 pt-1">
            <MonthlyButton placement="support-page" />
            <DonateButton variant="secondary" placement="support-page" />
          </div>
          <p className="lc-hint m-0 text-[14px]">
            Support is voluntary. For questions, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className={TEXT_LINK}>
              {CONTACT_EMAIL}
            </a>
            .
          </p>
        </OutsideStore>
      </article>

      <SiteSection id="modders" title="The modders">
        <OutsideStore>
          <p className={READ}>Each button goes straight to the modder’s own page.</p>
        </OutsideStore>
        <div className="flex flex-col gap-10 pt-2">
          {GROUPS.map((g) => {
            const list = modders.filter((m) => m.role === g.role);
            return list.length ? (
              <section key={g.role} aria-labelledby={`modders-${g.role}`} className="flex flex-col gap-3">
                <h3 id={`modders-${g.role}`} className="lc-h3">
                  {g.title}
                </h3>
                <ul className="m-0 flex list-none flex-col p-0">
                  {list.map((m) => (
                    <ModderRow key={m.name} m={m} />
                  ))}
                </ul>
              </section>
            ) : null;
          })}
        </div>
      </SiteSection>
    </SitePage>
  );
}
