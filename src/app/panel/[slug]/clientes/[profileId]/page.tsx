import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getCustomerDetail } from "@/server/modules/cards/service";
import { getCustomerVisits } from "@/server/modules/barbershop/visits";
import { requireBusiness } from "@/server/web/session";
import { anonymizeCustomerAction } from "../../actions";
import { AdjustStamps } from "./adjust-stamps";
import { Email } from "@/components/ui/email";

export const metadata = { title: "Cliente" };

export default async function CustomerPage({ params }: PageProps<"/panel/[slug]/clientes/[profileId]">) {
  const { slug, profileId } = await params;
  const b = await requireBusiness(slug);
  const p = await getCustomerDetail(b.actor, b.businessId, profileId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  // Solo con el módulo de citas activo (si no, devuelve null y no se muestra el bloque).
  const visits = await getCustomerVisits(b.actor, b.businessId, p.id);
  const canAdjust = can(b.actor, "stamp:adjust", b.businessId);
  const canPrivacy = can(b.actor, "customer:privacy", b.businessId);

  return (
    <div className="grid gap-6">
      <PageHeader
        title={p.displayName}
        description={
          p.anonymizedAt ? (
            `Datos anonimizados el ${formatDate(p.anonymizedAt)}`
          ) : (
            <>
              <Email value={p.customer.email} />
              {p.phone ? ` · ${p.phone}` : ""} · cliente desde {formatDate(p.createdAt)}
            </>
          )
        }
      />
      {visits ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.visits.title}</CardTitle>
            <CardDescription>
              {visits.total === 0
                ? t.visits.none
                : t.visits.breakdown.replace("{n}", String(visits.fromAppointments)).replace("{m}", String(visits.fromStamps))}
            </CardDescription>
          </CardHeader>
          {visits.total > 0 ? (
            <CardContent className="grid gap-1 text-sm sm:grid-cols-2">
              <p>
                {t.visits.total}: <span className="font-semibold">{visits.total}</span>
              </p>
              <p>
                {t.visits.last}: <span className="font-semibold">{formatDateTime(visits.lastVisitAt, visits.timezone)}</span>
              </p>
            </CardContent>
          ) : null}
        </Card>
      ) : null}
            {p.cards.map((c) => (
        <Card key={c.id}>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{c.program.stampIcon} {c.program.name}</CardTitle>
              <CardDescription className="font-mono">{c.publicCode}</CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-lg font-semibold tabular-nums">{c.stampCount}/{c.program.stampsRequired}</span>
              <StatusBadge status={c.status} label={t.enums.cardStatus[c.status]} />
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            {c.rewards.length ? (
              <div>
                <h3 className="mb-2 text-sm font-medium">Recompensas</h3>
                <ul className="grid gap-1 text-sm">
                  {c.rewards.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={r.status} label={t.enums.rewardStatus[r.status]} />
                      {r.description} · ciclo {r.cycle}
                      {r.redeemedAt ? <span className="text-muted-foreground">· {formatDateTime(r.redeemedAt)} por {r.redeemedBy?.name ?? "—"}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <h3 className="mb-2 text-sm font-medium">Historial de sellos</h3>
              <Table>
                <THead>
                  <tr><TH>Fecha</TH><TH>Tipo</TH><TH>Cambio</TH><TH className="hidden sm:table-cell">Empleado</TH><TH className="hidden md:table-cell">Motivo</TH></tr>
                </THead>
                <TBody>
                  {c.stampTransactions.map((tx) => (
                    <TR key={tx.id}>
                      <TD className="whitespace-nowrap">{formatDateTime(tx.createdAt)}</TD>
                      <TD>{t.enums.txType[tx.type]}</TD>
                      <TD className="tabular-nums">{tx.delta > 0 ? `+${tx.delta}` : tx.delta}</TD>
                      <TD className="hidden sm:table-cell">{tx.performedBy?.name ?? "Sistema"}</TD>
                      <TD className="hidden md:table-cell text-muted-foreground">{tx.reason ?? "—"}</TD>
                    </TR>
                  ))}
                  {c.stampTransactions.length === 0 ? (
                    <TR><TD colSpan={5} className="text-muted-foreground">Sin movimientos.</TD></TR>
                  ) : null}
                </TBody>
              </Table>
            </div>
            {canAdjust && c.status === "ACTIVE" ? <AdjustStamps slug={slug} cardId={c.id} /> : null}
          </CardContent>
        </Card>
      ))}
      {canPrivacy && !p.anonymizedAt ? (
        <Card>
          <CardHeader>
            <CardTitle>Privacidad</CardTitle>
            <CardDescription>Atiende las solicitudes de acceso o eliminación de datos del cliente.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <a href={`/panel/${slug}/clientes/${p.id}/exportar`} className="inline-flex h-8 items-center rounded-md border bg-white px-3 text-xs font-medium hover:bg-muted">
              Exportar datos (JSON)
            </a>
            <ConfirmAction
              action={anonymizeCustomerAction.bind(null, slug, p.id)}
              title="¿Eliminar los datos de este cliente?"
              description="Se anonimizan su nombre y teléfono, y sus tarjetas en este negocio quedan revocadas. El historial se conserva sin datos personales. No se puede deshacer."
              confirmLabel="Eliminar datos"
              successMessage="Datos del cliente eliminados"
              danger
            >
              Eliminar datos del cliente
            </ConfirmAction>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
