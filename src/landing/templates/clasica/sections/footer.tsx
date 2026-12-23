import { t } from "@/i18n";
import type { LandingProps } from "@/landing/types";

export function Footer({ site }: Pick<LandingProps, "site">) {
  return (
    <footer className="border-t border-divider px-5 py-8 text-sm text-muted-foreground">
      <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-3">
        <p>© {new Date().getFullYear()} {site.business.name}</p>
        <p>{t.website.landing.poweredBy}</p>
      </div>
    </footer>
  );
}
