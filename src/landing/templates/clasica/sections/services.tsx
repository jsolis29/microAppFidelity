import { t } from "@/i18n";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { Section } from "./shared";

export function Services({ site }: Pick<LandingProps, "site">) {
  const { services } = site.content;
  if (services.length === 0) return null;
  return (
    <Section id={SECTION_IDS.services} title={t.website.landing.servicesTitle} muted>
      <ul className="grid gap-3 sm:grid-cols-2">
        {services.map((s, i) => (
          <li key={i} className="rounded-lg border border-border bg-background p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-semibold">{s.name}</h3>
              {s.price ? <span className="shrink-0 font-semibold" style={{ color: site.business.primaryColor }}>{s.price}</span> : null}
            </div>
            {s.description ? <p className="mt-1 text-sm text-muted-foreground">{s.description}</p> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
