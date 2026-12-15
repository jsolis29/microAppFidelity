import type { AppointmentStatus } from "@/generated/prisma/enums";

/** Color de la insignia de estado de una cita (siempre acompaña al texto del estado, nunca va solo). */
export const STATUS_TONE: Record<AppointmentStatus, "warning" | "success" | "neutral" | "info" | "danger"> = {
  PENDING: "warning",
  CONFIRMED: "success",
  COMPLETED: "info",
  CANCELLED: "neutral",
  NO_SHOW: "danger",
};
