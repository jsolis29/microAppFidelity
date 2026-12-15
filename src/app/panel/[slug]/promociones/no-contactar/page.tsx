import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, PhoneOff } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { Alert, EmptyState, PageHeader } from "@/components/ui/misc";
import { formatDate, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { listContactExclusions } from "@/server/modules/messaging/exclusions";
import { requireBusiness } from "@/server/web/session";
import { removeContactExclusionAction } from "../actions";
import { AddExclusionForm } from "./add-exclusion-form";

export const metadata = { title: "No contactar" };

const s = t.exclusions;

/** Lista "no contactar" (INC-09, PRO-RN-23). Ver: OWNER, MANAGER (y super admin). Cambiar: OWNER y MANAGER. */
export default async function ContactExclusionsPage({ params }: PageProps<"/panel/[slug]/promociones/no-contactar">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const data = await listContactExclusions(b.actor, b.businessId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  });
  const canManage = can(b.actor, "contact:exclude", b.businessId);
  const base = `/panel/${slug}/promociones`;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={base} className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {t.promotions.backToList}
        </Link>
      </div>
      <PageHeader title={s.title} description={s.description} />

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{s.add}</CardTitle>
          </CardHeader>
          <CardContent>
            <AddExclusionForm slug={slug} />
          </CardContent>
        </Card>
      ) : (
        <Alert>{s.readOnly}</Alert>
      )}

      {data.active.length === 0 ? (
        <EmptyState icon={<PhoneOff />} title={s.empty} description={s.emptyHint} />
      ) : (
        <ul className="grid gap-3" aria-label={s.title}>
          {data.active.map((x) => (
            <li key={x.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="grid gap-0.5 text-sm">
                    <span className="font-mono text-base">{x.phoneE164}</span>
                    <span>{s.reasons[x.reason]}</span>
                    <span className="text-xs text-muted-foreground">
                      {s.columns.since}: {formatDate(x.createdAt)}
                      {x.createdByName ? ` · ${s.columns.by}: ${x.createdByName}` : ""}
                    </span>
                  </div>
                  {canManage ? (
                    <ConfirmAction
                      action={removeContactExclusionAction.bind(null, slug, x.id)}
                      title={s.removeTitle.replace("{telefono}", x.phoneE164)}
                      description={s.removeDescription}
                      confirmLabel={s.remove}
                      successMessage={s.removed}
                      size="lg"
                    >
                      {s.remove}
                    </ConfirmAction>
                  ) : null}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {data.removed.length ? (
        <section className="grid gap-2">
          <h2 className="text-sm font-medium">{s.historyTitle}</h2>
          <ul className="divide-y rounded-md border text-sm">
            {data.removed.map((x) => (
              <li key={x.id} className="grid gap-0.5 px-3 py-2">
                <span className="font-mono">{x.phoneE164}</span>
                <span className="text-xs text-muted-foreground">
                  {s.reasons[x.reason]} · {s.historyRemoved.replace("{fecha}", formatDate(x.removedAt))}
                  {x.removedByName ? ` · ${x.removedByName}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
