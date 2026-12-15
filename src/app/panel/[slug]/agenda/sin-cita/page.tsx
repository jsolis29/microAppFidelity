import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getBookingSetup } from "@/server/modules/barbershop/agenda-service";
import { requireBusiness } from "@/server/web/session";
import { registerWalkInAction, searchAgendaCustomersAction } from "../actions";
import { WalkInForm } from "../booking-form";

export const metadata = { title: "Llegada sin cita" };

const a = t.agenda;

export default async function WalkInPage({ params, searchParams }: PageProps<"/panel/[slug]/agenda/sin-cita">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  const agendaHref = `/panel/${slug}/agenda`;
  if (!can(b.actor, "appointment:manage", b.businessId)) redirect(agendaHref);
  const setup = await getBookingSetup(b.actor, b.businessId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const barbero = typeof sp.barbero === "string" && setup.professionals.some((p) => p.id === sp.barbero) ? sp.barbero : undefined;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={agendaHref} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" /> {a.backToAgenda}
        </Link>
      </div>
      <PageHeader title={a.walkInTitle} description={a.walkInHint} />
      {setup.services.length === 0 || setup.professionals.length === 0 ? (
        <Alert tone="warning">{a.setupCatalog}</Alert>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <WalkInForm
              action={registerWalkInAction.bind(null, slug)}
              services={setup.services.map((s) => ({ id: s.id, label: `${s.name} · ${s.durationMinutes} ${t.barbershop.minutes}` }))}
              professionals={setup.professionals}
              searchCustomers={can(b.actor, "customer:read", b.businessId) ? searchAgendaCustomersAction.bind(null, slug) : null}
              agendaHref={agendaHref}
              initialProfessionalId={barbero}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
