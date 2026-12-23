import { t } from "@/i18n";
import { SECTION_IDS, type LandingProps } from "@/landing/types";
import { BrandLink, Section } from "./shared";

const l = t.website.landing;

/** Tarjeta de fidelidad: el registro se hace en SelloClub (APP_URL), donde viven la sesión del cliente y los pases. */
export function Loyalty({ site }: Pick<LandingProps, "site">) {
  if (site.programs.length === 0) return null;
  const color = site.business.primaryColor;
  return (
    <Section id={SECTION_IDS.loyalty} title={l.loyaltyTitle}>
      <p className="mb-6 max-w-2xl text-muted-foreground">{l.loyaltyDescription}</p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {site.programs.map((p) => (
          <li key={p.id} className="flex flex-col rounded-lg border border-border bg-surface p-5">
            <div className="flex items-start gap-3">
              <span className="text-4xl leading-none" aria-hidden>{p.stampIcon}</span>
              <div className="min-w-0">
                <h3 className="type-title text-xl">{p.name}</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {p.description ?? l.loyaltyReward.replace("{n}", String(p.stampsRequired)).replace("{premio}", p.rewardDescription)}
                </p>
              </div>
            </div>
            <div className="mt-5">
              <BrandLink href={p.joinUrl} color={color}>{l.loyaltyCta}</BrandLink>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm">
        <a href={site.myCardsUrl} className="inline-flex min-h-11 items-center underline underline-offset-4">{l.myCards}</a>
      </p>
    </Section>
  );
}
