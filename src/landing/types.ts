import type { PublicSite } from "@/server/modules/website/service";

/** Lo que recibe toda plantilla. Son datos serializables y ya filtrados: solo lo público de un negocio. */
export interface LandingProps {
  site: PublicSite;
  logoUrl: string | null;
}

/**
 * Enlaces internos de la landing: siempre <a> normales (anclas o URL absolutas), nunca next/link. En un dominio
 * propio el proxy reescribe las rutas, y la precarga de next/link no pasa por esa reescritura.
 */
export const SECTION_IDS = { services: "servicios", loyalty: "tarjeta", booking: "agendar", contact: "contacto" } as const;
