import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, Scissors, UserRound } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { CheckboxField, SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { Alert, EmptyState, PageHeader, GroupedList } from "@/components/ui/misc";
import { currencySymbol, formatMoney, t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { centsToPriceInput } from "@/server/modules/barbershop/domain";
import { getAppointmentStampSettings } from "@/server/modules/barbershop/appointment-stamp-service";
import { getBookingLink } from "@/server/modules/barbershop/booking-link";
import { getBarbershopCatalog } from "@/server/modules/barbershop/service";
import { requireBusiness } from "@/server/web/session";
import {
  createCatalogServiceAction,
  createProfessionalAction,
  setCatalogServiceActiveAction,
  setProfessionalActiveAction,
  updateAppointmentStampSettingsAction,
  updateCatalogServiceAction,
  updateProfessionalAction,
  setBookingLinkAction,
} from "./actions";
import { BookingLinkButtons } from "./booking-link-buttons";

export const metadata = { title: "Servicios y horarios" };

const s = t.barbershop;
const l = t.bookingLink;

/** Descripción del diálogo de desactivar, con aviso de citas próximas si las hay (no bloquea). */
function withAffected(description: string, futureAppointments: number) {
  return futureAppointments > 0 ? `${description} ${s.affectedConfirmHint.replace("{n}", String(futureAppointments))}` : description;
}

type StaffOption = { id: string; role: "OWNER" | "MANAGER" | "EMPLOYEE"; name: string };

function ProfessionalFields({
  name,
  sortOrder,
  link,
}: {
  name?: string;
  sortOrder?: number;
  /** Solo al editar (INC-14): miembros activos del equipo y el vínculo actual. */
  link?: { staff: StaffOption[]; membershipId: string | null };
}) {
  return (
    <>
      <TextField label={s.name} name="name" defaultValue={name} maxLength={80} required />
      <TextField label={s.sortOrder} name="sortOrder" type="number" min={0} max={999} defaultValue={sortOrder ?? 0} hint={s.sortOrderHint} />
      {link ? (
        <SelectField
          className="sm:col-span-2"
          label={s.linkedMember}
          name="membershipId"
          defaultValue={link.membershipId ?? ""}
          hint={s.linkedMemberHint}
          options={[
            { value: "", label: s.linkedMemberNone },
            ...link.staff.map((m) => ({ value: m.id, label: `${m.name} · ${t.enums.role[m.role]}` })),
          ]}
        />
      ) : null}
    </>
  );
}

function ServiceFields(d: { currency: string; name?: string; description?: string | null; durationMinutes?: number; price?: string; sortOrder?: number }) {
  return (
    <>
      <TextField label={s.name} name="name" defaultValue={d.name} maxLength={80} required />
      <TextField label={s.durationMinutes} name="durationMinutes" type="number" min={5} max={480} step={5} defaultValue={d.durationMinutes ?? 30} hint={s.durationHint} required />
      <TextField label={`${s.price} (${currencySymbol(d.currency)})`} name="price" inputMode="decimal" defaultValue={d.price ?? ""} hint={s.priceHint} />
      <TextField label={s.sortOrder} name="sortOrder" type="number" min={0} max={999} defaultValue={d.sortOrder ?? 0} hint={s.sortOrderHint} />
      <TextAreaField className="sm:col-span-2" label={s.descriptionField} name="description" defaultValue={d.description ?? ""} maxLength={300} />
    </>
  );
}

export default async function BarbershopPage({ params }: PageProps<"/panel/[slug]/barberia">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  const catalog = await getBarbershopCatalog(b.actor, b.businessId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const link = await getBookingLink(b.actor, b.businessId);
  const bookable = catalog.professionals.some((p) => p.active) && catalog.services.some((x) => x.active);
  const canManage = can(b.actor, "schedule:manage", b.businessId);
  // Sello por cita: solo propietario o administrador (business:update) lo configuran.
  const stampSettings = can(b.actor, "business:update", b.businessId) ? await getAppointmentStampSettings(b.actor, b.businessId) : null;

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title={s.title} description={s.description} />
      {!canManage ? <Alert>{s.readOnly}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>{l.title}</CardTitle>
          <CardDescription>{l.description}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {link.url && !bookable ? <Alert tone="warning">{l.needsCatalog}</Alert> : null}
          {link.url ? (
            <>
              <BookingLinkButtons url={link.url} businessName={b.businessName} />
              <p className="text-sm text-muted-foreground">{l.privacy}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{l.off}</p>
          )}
          {link.canManage ? (
            link.url ? (
              <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
                <ConfirmAction action={setBookingLinkAction.bind(null, slug, "rotate")} title={l.rotateTitle} description={l.rotateDescription} confirmLabel={l.rotate} successMessage={l.rotated}>
                  {l.rotate}
                </ConfirmAction>
                <ConfirmAction action={setBookingLinkAction.bind(null, slug, "disable")} title={l.disableTitle} description={l.disableDescription} confirmLabel={l.disable} successMessage={l.disabled}>
                  {l.disable}
                </ConfirmAction>
              </div>
            ) : (
              <ActionForm action={setBookingLinkAction.bind(null, slug, "enable")} successMessage={l.enabled}>
                <div><SubmitButton>{l.enable}</SubmitButton></div>
              </ActionForm>
            )
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{s.professionals}</CardTitle>
          <CardDescription>{s.professionalsHint}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {catalog.professionals.length === 0 ? (
            <EmptyState icon={<UserRound />} title={s.noProfessionals} description={s.noProfessionalsHint} />
          ) : (
            <GroupedList>
              {catalog.professionals.map((p) => (
                <li key={p.id} className="grid gap-1 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={p.active ? "font-medium" : "font-medium text-muted-foreground line-through"}>{p.name}</span>
                      {p.linkedMemberName ? <span className="text-sm text-muted-foreground">{s.linkedTo.replace("{nombre}", p.linkedMemberName)}</span> : null}
                      <Link href={`/panel/${slug}/barberia/${p.id}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium underline underline-offset-4">
                        <CalendarClock className="size-4" /> {s.schedule}
                      </Link>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={p.active ? "success" : "neutral"}>{p.active ? s.active : s.inactive}</Badge>
                      {canManage ? (
                        p.active ? (
                          <ConfirmAction
                            action={setProfessionalActiveAction.bind(null, slug, p.id, false)}
                            title={`${s.deactivate}: ${p.name}`}
                            description={withAffected(s.deactivateProfessionalDescription, p.futureAppointments)}
                            confirmLabel={s.deactivate}
                            successMessage={s.deactivated}
                            noticeLabel={s.viewAffected}
                          >
                            {s.deactivate}
                          </ConfirmAction>
                        ) : (
                          <ConfirmAction
                            action={setProfessionalActiveAction.bind(null, slug, p.id, true)}
                            title={`${s.activate}: ${p.name}`}
                            description={s.activateDescription}
                            confirmLabel={s.activate}
                            successMessage={s.activated}
                          >
                            {s.activate}
                          </ConfirmAction>
                        )
                      ) : null}
                    </div>
                  </div>
                  {canManage ? (
                    <details>
                      <summary className="cursor-pointer py-3 text-sm text-muted-foreground">{s.edit}</summary>
                      <ActionForm action={updateProfessionalAction.bind(null, slug, p.id)} successMessage={s.saved} className="mt-1 sm:grid-cols-2">
                        <ProfessionalFields name={p.name} sortOrder={p.sortOrder} link={{ staff: catalog.staff, membershipId: p.membershipId }} />
                        <div className="sm:col-span-2"><SubmitButton>{s.save}</SubmitButton></div>
                      </ActionForm>
                    </details>
                  ) : null}
                </li>
              ))}
            </GroupedList>
          )}
          {canManage ? (
            <details className="rounded-md border border-border px-3 open:pb-3" open={catalog.professionals.length === 0}>
              <summary className="cursor-pointer py-3 text-sm font-medium">{s.newProfessional}</summary>
              <ActionForm action={createProfessionalAction.bind(null, slug)} successMessage={s.saved} className="mt-1 sm:grid-cols-2">
                <ProfessionalFields />
                <div className="sm:col-span-2"><SubmitButton>{s.add}</SubmitButton></div>
              </ActionForm>
            </details>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{s.services}</CardTitle>
          <CardDescription>{s.servicesHint}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {catalog.services.length === 0 ? (
            <EmptyState icon={<Scissors />} title={s.noServices} description={s.noServicesHint} />
          ) : (
            <GroupedList>
              {catalog.services.map((svc) => (
                <li key={svc.id} className="grid gap-1 px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="grid gap-0.5">
                      <span className={svc.active ? "font-medium" : "font-medium text-muted-foreground line-through"}>{svc.name}</span>
                      <span className="text-sm text-muted-foreground">
                        {svc.durationMinutes} {s.minutes}
                        {svc.priceCents !== null ? ` · ${formatMoney(svc.priceCents, catalog.currency)}` : null}
                      </span>
                      {svc.description ? <span className="text-sm text-muted-foreground">{svc.description}</span> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={svc.active ? "success" : "neutral"}>{svc.active ? s.active : s.inactive}</Badge>
                      {canManage ? (
                        svc.active ? (
                          <ConfirmAction
                            action={setCatalogServiceActiveAction.bind(null, slug, svc.id, false)}
                            title={`${s.deactivate}: ${svc.name}`}
                            description={withAffected(s.deactivateServiceDescription, svc.futureAppointments)}
                            confirmLabel={s.deactivate}
                            successMessage={s.deactivated}
                            noticeLabel={s.viewAffected}
                          >
                            {s.deactivate}
                          </ConfirmAction>
                        ) : (
                          <ConfirmAction
                            action={setCatalogServiceActiveAction.bind(null, slug, svc.id, true)}
                            title={`${s.activate}: ${svc.name}`}
                            description={s.activateDescription}
                            confirmLabel={s.activate}
                            successMessage={s.activated}
                          >
                            {s.activate}
                          </ConfirmAction>
                        )
                      ) : null}
                    </div>
                  </div>
                  {canManage ? (
                    <details>
                      <summary className="cursor-pointer py-3 text-sm text-muted-foreground">{s.edit}</summary>
                      <ActionForm action={updateCatalogServiceAction.bind(null, slug, svc.id)} successMessage={s.saved} className="mt-1 sm:grid-cols-2">
                        <ServiceFields
                          currency={catalog.currency}
                          name={svc.name}
                          description={svc.description}
                          durationMinutes={svc.durationMinutes}
                          price={svc.priceCents !== null ? centsToPriceInput(svc.priceCents) : ""}
                          sortOrder={svc.sortOrder}
                        />
                        <div className="sm:col-span-2"><SubmitButton>{s.save}</SubmitButton></div>
                      </ActionForm>
                    </details>
                  ) : null}
                </li>
              ))}
            </GroupedList>
          )}
          {canManage ? (
            <details className="rounded-md border border-border px-3 open:pb-3" open={catalog.services.length === 0}>
              <summary className="cursor-pointer py-3 text-sm font-medium">{s.newService}</summary>
              <ActionForm action={createCatalogServiceAction.bind(null, slug)} successMessage={s.saved} className="mt-1 sm:grid-cols-2">
                <ServiceFields currency={catalog.currency} />
                <div className="sm:col-span-2"><SubmitButton>{s.add}</SubmitButton></div>
              </ActionForm>
            </details>
          ) : null}
        </CardContent>
      </Card>

      {stampSettings ? (
        <Card>
          <CardHeader>
            <CardTitle>{s.stampSettingsTitle}</CardTitle>
            <CardDescription>{s.stampSettingsHint}</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateAppointmentStampSettingsAction.bind(null, slug)} successMessage={s.stampSettingsSaved}>
              <SelectField
                label={s.stampMode}
                name="mode"
                defaultValue={stampSettings.mode}
                options={(["OFFER", "AUTO", "OFF"] as const).map((m) => ({ value: m, label: s.stampModes[m] }))}
              />
              <SelectField
                label={s.stampProgram}
                name="programId"
                defaultValue={stampSettings.programId ?? ""}
                hint={s.stampProgramHint}
                options={[
                  { value: "", label: s.stampProgramAuto },
                  ...stampSettings.programs.map((p) => ({ value: p.id, label: p.status === "ACTIVE" ? p.name : `${p.name} (${t.enums.programStatus[p.status]})` })),
                ]}
              />
              <CheckboxField label={s.stampAutoIssue} name="autoIssueCard" defaultChecked={stampSettings.autoIssueCard} hint={s.stampAutoIssueHint} />
              <div>
                <SubmitButton>{t.common.save}</SubmitButton>
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
