-- El precio del servicio es opcional (p. ej. una sesión de un paquete ya pagado). La cita copia el del servicio.
-- Los CHECK "price_cents" >= 0 siguen valiendo: con NULL no fallan.
ALTER TABLE "catalog_services" ALTER COLUMN "price_cents" DROP NOT NULL;
ALTER TABLE "appointments" ALTER COLUMN "price_cents" DROP NOT NULL;
