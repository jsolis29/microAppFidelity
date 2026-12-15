-- INC-13 (CIT-18): recordatorio de cita por wa.me. Se registra en el historial de la cita (appointment_events,
-- solo inserción, con RLS forzada desde 20261217000000): no hace falta tabla ni columnas nuevas.
-- AlterEnum
ALTER TYPE "AppointmentEventType" ADD VALUE 'REMINDER_OPENED';
