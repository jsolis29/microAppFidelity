import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/misc";
import { serviceOptionLabel, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getBookingSetup } from "@/server/modules/barbershop/agenda-service";
import { parseLocalDate } from "@/server/modules/barbershop/scheduling";
import { requireBusiness } from "@/server/web/session";
import { createAppointmentAction, findSlotsAction, previewSeriesAction, searchAgendaCustomersAction } from "../actions";
import { BookingForm } from "../booking-form";

export const metadata = { title: "Nueva cita" };

const a = t.agenda;

export default async function NewAppointmentPage({ params, searchParams }: PageProps<"/panel/[slug]/agenda/nueva">) {
  const { slug } = await params;
  const sp = await searchParams;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "appointment:manage", b.businessId)) redirect(`/panel/${slug}/agenda`);
  const setup = await getBookingSetup(b.actor, b.businessId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const fecha = typeof sp.fecha === "string" && parseLocalDate(sp.fecha) && sp.fecha >= setup.today && sp.fecha <= setup.maxDate ? sp.fecha : setup.today;
  const barbero = typeof sp.barbero === "string" && setup.professionals.some((p) => p.id === sp.barbero) ? sp.barbero : undefined;
  const agendaHref = `/panel/${slug}/agenda`;

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href={`${agendaHref}?vista=dia&fecha=${fecha}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
          <ArrowLeft className="size-4" /> {a.backToAgenda}
        </Link>
      </div>
      <PageHeader title={a.newAppointment} />
      {setup.services.length === 0 || setup.professionals.length === 0 ? (
        <Alert tone="warning">{a.setupCatalog}</Alert>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <BookingForm
              mode="create"
              action={createAppointmentAction.bind(null, slug)}
              findSlots={findSlotsAction.bind(null, slug)}
              previewSeries={previewSeriesAction.bind(null, slug)}
              searchCustomers={can(b.actor, "customer:read", b.businessId) ? searchAgendaCustomersAction.bind(null, slug) : null}
              services={setup.services.map((s) => ({ id: s.id, label: serviceOptionLabel(s, setup.currency) }))}
              professionals={setup.professionals}
              timezone={setup.timezone}
              minDate={setup.today}
              maxDate={setup.maxDate}
              agendaHref={agendaHref}
              initial={{ serviceId: setup.services.length === 1 ? setup.services[0]!.id : undefined, professionalId: barbero, date: fecha }}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
