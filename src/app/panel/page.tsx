import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { EmptyState, GroupedList } from "@/components/ui/misc";
import { t } from "@/i18n";
import { isSuperAdmin } from "@/server/auth/rbac";
import { requireStaff } from "@/server/web/session";

/** Selector de negocio: entra directo si el usuario solo pertenece a uno. */
export default async function PanelIndex() {
  const actor = await requireStaff();
  if (actor.memberships.length === 1 && !isSuperAdmin(actor)) redirect(`/panel/${actor.memberships[0]!.businessSlug}`);
  if (actor.memberships.length === 0 && isSuperAdmin(actor)) redirect("/admin");
  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <Logo />
      <h1 className="type-display mb-5 mt-8 text-[2.125rem]">Elige un negocio</h1>
      {actor.memberships.length === 0 ? (
        <EmptyState title="No perteneces a ningún negocio" description="Pide a un administrador que te invite." />
      ) : (
        <GroupedList>
          {actor.memberships.map((m) => (
            <li key={m.businessId}>
              <Link href={`/panel/${m.businessSlug}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-muted">
                <span className="font-medium">{m.businessName}</span>
                <span className="text-xs text-muted-foreground">{t.enums.role[m.role]}</span>
              </Link>
            </li>
          ))}
          {isSuperAdmin(actor) ? (
            <li>
              <Link href="/admin" className="flex min-h-14 items-center px-4 py-3 font-medium hover:bg-muted">Panel de super admin</Link>
            </li>
          ) : null}
        </GroupedList>
      )}
    </div>
  );
}
