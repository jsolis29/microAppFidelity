/** Datos de la petición relevantes para seguridad/auditoría (los rellena la capa web). */
export interface RequestContext {
  ip?: string | null;
  userAgent?: string | null;
}
