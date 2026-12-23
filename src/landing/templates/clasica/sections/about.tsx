import { t } from "@/i18n";
import type { LandingProps } from "@/landing/types";
import { Section } from "./shared";

export function About({ site }: Pick<LandingProps, "site">) {
  const text = site.content.about ?? site.business.description;
  if (!text) return null;
  return (
    <Section title={t.website.landing.aboutTitle}>
      <p className="max-w-3xl whitespace-pre-line text-lg leading-relaxed">{text}</p>
    </Section>
  );
}
