import { z } from "zod";
import { t } from "@/i18n";
import { cedulaSchema } from "@/server/lib/cedula";
import { optionalText, uuidSchema } from "@/server/lib/validation";
import { emailSchema } from "@/server/modules/auth/schemas";
import { RECURRENCE_MONTHS, RECURRENCE_WEEKS } from "./recurrence";
import { isValidServiceDuration, parsePriceToCents } from "./domain";
import { MAX_PROFESSIONAL_FILTER } from "./agenda-week";
import { addDaysToDate, parseLocalDate, parseTimeOfDay, validateWeeklySchedule } from "./scheduling";

const nameSchema = z.string({ error: "Escribe el nombre." }).trim().min(1, "Escribe el nombre.").max(80, "Máximo 80 caracteres.");

const sortOrderSchema = z.coerce
  .number({ error: "Número inválido." })
  .int("Debe ser un número entero.")
  .min(0, "Mínimo 0.")
  .max(999, "Máximo 999.")
  .optional()
  .transform((v) => v ?? 0);

export const professionalSchema = z.object({
  name: nameSchema,
  sortOrder: sortOrderSchema,
});

/**
 * Editar un barbero (INC-14): además del nombre y el orden, el vínculo opcional a una membresía del equipo.
 * Ausente = no se toca; "" = quitar el vínculo; UUID = vincular.
 */
export const professionalUpdateSchema = professionalSchema.extend({
  membershipId: z
    .union([uuidSchema, z.literal("")], { error: "Miembro inválido." })
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "" ? null : v.toLowerCase())),
});

export const catalogServiceSchema = z.object({
  name: nameSchema,
  description: optionalText(300, "Máximo 300 caracteres."),
  durationMinutes: z.coerce
    .number({ error: "Indica la duración en minutos." })
    .refine(isValidServiceDuration, "Entre 5 y 480 minutos, en múltiplos de 5."),
  /** Opcional: vacío = sin precio (no se muestra al cliente). */
  price: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === null || String(v).trim() === "") return null;
      const cents = parsePriceToCents(String(v));
      if (cents === null) {
        ctx.addIssue({ code: "custom", message: "Precio inválido. Usa solo números, con hasta 2 decimales (ej.: 7500)." });
        return z.NEVER;
      }
      return cents;
    }),
  sortOrder: sortOrderSchema,
});

export const activeSchema = z.object({
  active: z.union([z.boolean(), z.enum(["true", "false"])]).transform((v) => v === true || v === "true"),
});

export const appointmentsOverrideSchema = z.object({
  mode: z.enum(["auto", "on", "off"], { error: "Opción inválida." }),
});

// ───────────────────────── Horarios (INC-02) ─────────────────────────

const localDateSchema = z
  .string({ error: "Indica la fecha." })
  .trim()
  .refine((v) => parseLocalDate(v) !== null, "Fecha inválida (AAAA-MM-DD).");

const timeSchema = z
  .string()
  .trim()
  .refine((v) => parseTimeOfDay(v) !== null, "Hora inválida (HH:MM).")
  .transform((v) => parseTimeOfDay(v)!);

const shiftInputSchema = z.object({
  weekday: z.coerce.number().int().min(0).max(6),
  start: timeSchema,
  end: timeSchema,
});

/** Horario semanal completo; llega como JSON en el campo `shifts` del formulario o como arreglo. */
export const weeklyScheduleSchema = z.object({
  shifts: z
    .union([z.string(), z.array(z.unknown())], { error: "Horario inválido." })
    .transform((v, ctx) => {
      if (Array.isArray(v)) return v;
      try {
        return JSON.parse(v) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Horario inválido." });
        return z.NEVER;
      }
    })
    .pipe(z.array(shiftInputSchema, { error: "Horario inválido." }).max(28, "Demasiados turnos."))
    .transform((list, ctx) => {
      const shifts = list.map((s) => ({ weekday: s.weekday, startMinute: s.start, endMinute: s.end }));
      const messages = new Set(
        validateWeeklySchedule(shifts).map(({ index, problem }) => {
          const day = t.barbershop.weekdays[shifts[index]!.weekday];
          return day ? `${day}: ${t.barbershop.shiftProblems[problem]}` : t.barbershop.shiftProblems[problem];
        }),
      );
      for (const message of messages) ctx.addIssue({ code: "custom", message });
      return shifts;
    }),
});

export const timeOffSchema = z
  .object({
    startDate: localDateSchema,
    endDate: localDateSchema,
    startTime: timeSchema.optional(),
    endTime: timeSchema.optional(),
    reason: optionalText(200, "Máximo 200 caracteres."),
  })
  .superRefine((v, ctx) => {
    if ((v.startTime === undefined) !== (v.endTime === undefined)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "Indica las dos horas o ninguna." });
    }
    if (!parseLocalDate(v.startDate) || !parseLocalDate(v.endDate)) return; // ya reportado por el campo
    if (v.endDate < v.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "Debe ser igual o posterior al día de inicio." });
    else if (addDaysToDate(v.startDate, 366) < v.endDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "Máximo un año." });
  });

export const availabilityQuerySchema = z.object({
  professionalId: uuidSchema,
  serviceId: uuidSchema,
  date: localDateSchema,
});

// ───────────────────────── Citas (INC-03) ─────────────────────────

const optionalUuid = z
  .union([uuidSchema, z.literal("")])
  .optional()
  .transform((v) => v || undefined);

const guestNameSchema = z
  .string()
  .trim()
  .max(80, "Máximo 80 caracteres.")
  .optional()
  .transform((v) => v || undefined);

const guestPhoneSchema = z
  .string()
  .trim()
  .max(30, "Máximo 30 caracteres.")
  .regex(/^[+0-9 ()-]*$/, "Teléfono inválido.")
  .optional()
  .transform((v) => v || undefined);

const instantSchema = z.coerce.date({ error: "Elige un horario." }).refine((d) => !Number.isNaN(d.getTime()), "Elige un horario.");

/** Cliente de la cita: un perfil del negocio O un invitado sin registro (nombre obligatorio, teléfono opcional). */
const customerFields = {
  profileId: optionalUuid,
  guestName: guestNameSchema,
  guestPhone: guestPhoneSchema,
};

/**
 * "Guardar como cliente" (registro en el local): el cliente sin registro queda como cliente del negocio. Pide cédula
 * (su identificador en el negocio), correo (su identidad para entrar a Mis tarjetas) y que el personal confirme que
 * aceptó los términos en persona.
 */
const newCustomerFields = {
  newCustomer: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === "on" || v === "true"),
  guestCedula: z
    .union([cedulaSchema, z.literal("")])
    .optional()
    .transform((v) => v || undefined),
  guestEmail: z
    .union([emailSchema, z.literal("")])
    .optional()
    .transform((v) => v || undefined),
  termsAccepted: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === "on" || v === "true"),
};

function refineNewCustomer(v: { newCustomer: boolean; profileId?: string; guestName?: string; guestCedula?: string; guestEmail?: string; termsAccepted: boolean }, ctx: z.RefinementCtx) {
  if (!v.newCustomer) return;
  if (v.profileId) ctx.addIssue({ code: "custom", path: ["guestName"], message: "Elige un cliente registrado o registra uno nuevo, no ambos." });
  if (!v.guestName || v.guestName.length < 2) ctx.addIssue({ code: "custom", path: ["guestName"], message: "Escribe el nombre del cliente." });
  if (!v.guestCedula) ctx.addIssue({ code: "custom", path: ["guestCedula"], message: "Escribe la cédula del cliente." });
  if (!v.guestEmail) ctx.addIssue({ code: "custom", path: ["guestEmail"], message: "Escribe el correo del cliente." });
  if (!v.termsAccepted) ctx.addIssue({ code: "custom", path: ["termsAccepted"], message: "Confirma que el cliente aceptó los términos y la política de privacidad." });
}

function refineCustomer(v: { profileId?: string; guestName?: string; guestPhone?: string }, ctx: z.RefinementCtx, required: boolean) {
  if (v.profileId && (v.guestName || v.guestPhone)) {
    ctx.addIssue({ code: "custom", path: ["guestName"], message: "Elige un cliente registrado o escribe un cliente sin registro, no ambos." });
  } else if (!v.profileId && !v.guestName && (required || v.guestPhone)) {
    ctx.addIssue({ code: "custom", path: ["guestName"], message: "Elige un cliente o escribe el nombre del cliente sin registro." });
  }
}

/** Casilla de formulario: "on"/"true"/true = marcada. */
const checkbox = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

const oneOf = (allowed: readonly number[], message: string) => z.coerce.number({ error: message }).refine((v) => allowed.includes(v), message);
const repeatWeeks = oneOf(RECURRENCE_WEEKS, "Elige cada cuánto se repite.");
const repeatMonths = oneOf(RECURRENCE_MONTHS, "Elige durante cuánto tiempo (máximo 1 año).");
const emptyAsUndefined = (v: unknown) => (v === "" ? undefined : v);

export const seriesPreviewSchema = z.object({ professionalId: uuidSchema, serviceId: uuidSchema, startsAt: instantSchema, repeatWeeks, repeatMonths });

export const createAppointmentSchema = z
  .object({
    professionalId: uuidSchema,
    serviceId: uuidSchema,
    startsAt: instantSchema,
    notes: optionalText(500, "Máximo 500 caracteres."),
    /** "Ya confirmó": la cita nace CONFIRMED. */
    confirmed: checkbox,
    /** Cita recurrente: cada N semanas durante M meses. Vacío = una sola cita. */
    repeatWeeks: z.preprocess(emptyAsUndefined, repeatWeeks.optional()),
    repeatMonths: z.preprocess(emptyAsUndefined, repeatMonths.optional()),
    /** Fechas que la vista previa mostró como omitidas ("2027-01-07,2027-01-21"). */
    seriesSkipped: z
      .string()
      .max(700)
      .optional()
      .transform((v) => (v ? v.split(",") : [])),
    ...customerFields,
    ...newCustomerFields,
  })
  .superRefine((v, ctx) => {
    if (v.repeatWeeks && !v.repeatMonths) ctx.addIssue({ code: "custom", path: ["repeatMonths"], message: "Elige durante cuánto tiempo (máximo 1 año)." });
    refineCustomer(v, ctx, true);
    refineNewCustomer(v, ctx);
  });

export const rescheduleAppointmentSchema = z.object({
  professionalId: uuidSchema,
  serviceId: uuidSchema,
  startsAt: instantSchema,
});

/** Notas y, opcionalmente, el cliente (si no se envía ninguno, se conserva el actual). */
export const updateAppointmentSchema = z
  .object({
    notes: optionalText(500, "Máximo 500 caracteres."),
    ...customerFields,
  })
  .superRefine((v, ctx) => refineCustomer(v, ctx, false));

/**
 * Lo que la pantalla mostraba al pedir el cambio (N-5, pantalla desactualizada). Si no coincide con la
 * cita, se responde CONFLICT. La UI siempre los envía; omitidos (llamadas internas) no se comprueban.
 */
const staleGuard = {
  expectedStatus: z.enum(["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"]).optional(),
  expectedStartsAt: z
    .union([z.coerce.date(), z.literal("")])
    .optional()
    .transform((v) => (v instanceof Date && !Number.isNaN(v.getTime()) ? v : undefined)),
};

export const appointmentTransitionSchema = z.object(staleGuard);

export const cancelAppointmentSchema = z.object({
  reason: optionalText(200, "Máximo 200 caracteres."),
  ...staleGuard,
});

/** Llegada sin cita (CIT-14): barbero, servicio y cliente opcional (registrado o invitado). */
export const walkInSchema = z
  .object({
    professionalId: uuidSchema,
    serviceId: uuidSchema,
    notes: optionalText(500, "Máximo 500 caracteres."),
    ...customerFields,
    ...newCustomerFields,
  })
  .superRefine((v, ctx) => {
    refineCustomer(v, ctx, false);
    refineNewCustomer(v, ctx);
  });

/** Anular quita una visita (y puede dejar un sello que revisar): el motivo es obligatorio (revisión PO INC-04). */
export const voidAttendanceSchema = z.object({
  reason: z
    .string({ error: "Indica el motivo de la anulación." })
    .trim()
    .min(3, "Indica el motivo de la anulación.")
    .max(200, "Máximo 200 caracteres."),
});

// ───────────────────────── Sello por cita (INC-05) ─────────────────────────

export const appointmentStampSettingsSchema = z.object({
  mode: z.enum(["OFF", "OFFER", "AUTO"], { error: "Opción inválida." }),
  /** Vacío = el único programa activo. */
  programId: optionalUuid,
  autoIssueCard: checkbox,
});

/** Filtro de varios barberos (INC-12): uno o varios UUID, sin repetir, máximo 20. Vacío = todos. */
const professionalIdsSchema = z
  .preprocess(
    (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]).filter((x) => x !== ""),
    z.array(uuidSchema).max(MAX_PROFESSIONAL_FILTER, `Elige como máximo ${MAX_PROFESSIONAL_FILTER} profesionales.`),
  )
  .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);

export const agendaDaySchema = z.object({
  date: localDateSchema.optional(),
  /** Un solo barbero (enlaces anteriores a INC-12); se suma a `professionalIds`. */
  professionalId: optionalUuid,
  professionalIds: professionalIdsSchema,
  /** "Todos" pedido explícitamente (INC-14): evita abrir en "Mis citas" a un barbero vinculado. */
  explicitAll: checkbox,
});

/** Vista semanal (INC-12): cualquier fecha de la semana (por defecto hoy) y barberos opcionales. */
export const agendaWeekSchema = z.object({
  date: localDateSchema.optional(),
  professionalIds: professionalIdsSchema,
  explicitAll: checkbox,
});

/**
 * Revisión ligera de la agenda (auto-actualización): mismos filtros que la vista mostrada (semana o día) para
 * calcular una huella del rango visible y refrescar solo cuando algo cambia (cita nueva, confirmada, cancelada…).
 */
export const agendaRevisionSchema = z.object({
  view: z.enum(["semana", "dia"]).default("semana"),
  date: localDateSchema.optional(),
  professionalId: optionalUuid,
  professionalIds: professionalIdsSchema,
  explicitAll: checkbox,
});

/** Vincular una visita sin perfil a un cliente registrado del negocio (INC-14, CIT-17). */
export const linkCustomerSchema = z.object({
  profileId: z.string({ error: "Elige un cliente." }).uuid("Elige un cliente.").transform((v) => v.toLowerCase()),
});

const optionalLocalDate = z
  .union([localDateSchema, z.literal("")])
  .optional()
  .transform((v) => v || undefined);

/** Indicadores de citas (INC-06): rango de días locales (por defecto hoy) y barbero opcional. */
export const appointmentStatsSchema = z.object({
  from: optionalLocalDate,
  to: optionalLocalDate,
  professionalId: optionalUuid,
});

export const findSlotsSchema = z.object({
  serviceId: uuidSchema,
  date: localDateSchema,
  professionalId: optionalUuid,
  excludeAppointmentId: optionalUuid,
});

export const customerSearchSchema = z.object({
  q: z.string().trim().min(2, "Escribe al menos 2 letras.").max(80),
});

// ───────────────────────── Enlace para agendar ─────────────────────────

export const bookingLinkSchema = z.object({ mode: z.enum(["enable", "rotate", "disable"], { error: "Opción inválida." }) });

/** Consulta pública: sin `excludeAppointmentId`, que solo usa el personal al reprogramar. */
export const publicSlotsSchema = findSlotsSchema.omit({ excludeAppointmentId: true });

export const publicBookingSchema = z.object({
  professionalId: uuidSchema,
  serviceId: uuidSchema,
  startsAt: instantSchema,
  name: nameSchema,
  // Cédula: identificador del cliente en el negocio. Correo: su identidad global (acceso a Mis tarjetas).
  cedula: cedulaSchema,
  email: emailSchema,
  phone: z.string({ error: "Escribe tu teléfono." }).trim().min(1, "Escribe tu teléfono.").max(30, "Máximo 30 caracteres."),
  acceptTerms: checkbox.refine((v) => v, "Debes aceptar los términos y la política de privacidad."),
});
