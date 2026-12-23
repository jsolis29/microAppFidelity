import { t } from "@/i18n";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { whatsappUrl } from "@/server/modules/website/domain";
import { BrandLink, Section } from "./shared";

const l = t.website.landing;

export function hasContact({ business: b, content: c }: LandingProps["site"]): boolean {
  return Boolean(b.address || b.phone || c.hours || c.whatsapp || c.instagram || c.facebook || c.mapUrl);
}

export function Contact({ site }: Pick<LandingProps, "site">) {
  const { business: b, content: c } = site;
  const color = b.primaryColor;
  if (!hasContact(site)) return null;
  return (
    <Section id={SECTION_IDS.contact} title={l.contactTitle}>
      <div className="grid gap-8 sm:grid-cols-2">
        <div className="grid content-start gap-3">
          {b.address ? <p className="whitespace-pre-line text-lg">{b.address}</p> : null}
          {b.phone ? (
            <p>
              <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-11 items-center text-lg underline underline-offset-4">{b.phone}</a>
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {c.whatsapp ? <BrandLink href={whatsappUrl(c.whatsapp)} color={color} external>{l.whatsapp}</BrandLink> : null}
            {c.mapUrl ? <BrandLink href={c.mapUrl} color={color} outline external>{l.map}</BrandLink> : null}
          </div>
          {c.instagram || c.facebook ? (
            <ul className="flex flex-wrap gap-x-5 text-sm font-medium">
              {c.instagram ? (
                <li><a href={`https://www.instagram.com/${c.instagram}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">Instagram</a></li>
              ) : null}
              {c.facebook ? (
                <li><a href={c.facebook} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">Facebook</a></li>
              ) : null}
            </ul>
          ) : null}
        </div>
        {c.hours ? (
          <div>
            <h3 className="type-eyebrow mb-2">{l.hoursTitle}</h3>
            <p className="whitespace-pre-line">{c.hours}</p>
          </div>
        ) : null}
      </div>
    </Section>
  );
}
