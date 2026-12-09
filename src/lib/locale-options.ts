/**
 * Opciones de país, zona horaria y moneda para los formularios de negocio.
 * Los valores que se guardan siguen siendo códigos ISO / IANA; aquí solo se
 * les da un nombre legible. Valor por defecto de la plataforma: Costa Rica.
 */

export interface Option {
  value: string;
  label: string;
}

export const LOCALE_DEFAULTS = {
  country: "CR",
  timezone: "America/Costa_Rica",
  currency: "CRC",
} as const;

export const COUNTRY_OPTIONS: Option[] = [
  { value: "CR", label: "Costa Rica" },
  { value: "AR", label: "Argentina" },
  { value: "BO", label: "Bolivia" },
  { value: "CL", label: "Chile" },
  { value: "CO", label: "Colombia" },
  { value: "EC", label: "Ecuador" },
  { value: "SV", label: "El Salvador" },
  { value: "ES", label: "España" },
  { value: "US", label: "Estados Unidos" },
  { value: "GT", label: "Guatemala" },
  { value: "HN", label: "Honduras" },
  { value: "MX", label: "México" },
  { value: "NI", label: "Nicaragua" },
  { value: "PA", label: "Panamá" },
  { value: "PY", label: "Paraguay" },
  { value: "PE", label: "Perú" },
  { value: "PR", label: "Puerto Rico" },
  { value: "DO", label: "República Dominicana" },
  { value: "UY", label: "Uruguay" },
  { value: "VE", label: "Venezuela" },
];

export const TIMEZONE_OPTIONS: Option[] = [
  { value: "America/Costa_Rica", label: "América Central — Costa Rica (UTC−6)" },
  { value: "America/Guatemala", label: "América Central — Guatemala (UTC−6)" },
  { value: "America/El_Salvador", label: "América Central — El Salvador (UTC−6)" },
  { value: "America/Tegucigalpa", label: "América Central — Honduras (UTC−6)" },
  { value: "America/Managua", label: "América Central — Nicaragua (UTC−6)" },
  { value: "America/Panama", label: "Panamá (UTC−5)" },
  { value: "America/Mexico_City", label: "México — Ciudad de México (UTC−6)" },
  { value: "America/Bogota", label: "Colombia — Bogotá (UTC−5)" },
  { value: "America/Guayaquil", label: "Ecuador — Guayaquil (UTC−5)" },
  { value: "America/Lima", label: "Perú — Lima (UTC−5)" },
  { value: "America/Caracas", label: "Venezuela — Caracas (UTC−4)" },
  { value: "America/La_Paz", label: "Bolivia — La Paz (UTC−4)" },
  { value: "America/Santo_Domingo", label: "República Dominicana (UTC−4)" },
  { value: "America/Puerto_Rico", label: "Puerto Rico (UTC−4)" },
  { value: "America/Santiago", label: "Chile — Santiago" },
  { value: "America/Asuncion", label: "Paraguay — Asunción" },
  { value: "America/Buenos_Aires", label: "Argentina — Buenos Aires (UTC−3)" },
  { value: "America/Montevideo", label: "Uruguay — Montevideo (UTC−3)" },
  { value: "America/New_York", label: "EE. UU. — Este" },
  { value: "America/Chicago", label: "EE. UU. — Centro" },
  { value: "America/Denver", label: "EE. UU. — Montaña" },
  { value: "America/Los_Angeles", label: "EE. UU. — Pacífico" },
  { value: "Europe/Madrid", label: "España — Madrid" },
];

export const CURRENCY_OPTIONS: Option[] = [
  { value: "CRC", label: "Colón costarricense (₡)" },
  { value: "USD", label: "Dólar estadounidense (US$)" },
  { value: "MXN", label: "Peso mexicano" },
  { value: "GTQ", label: "Quetzal guatemalteco" },
  { value: "HNL", label: "Lempira hondureño" },
  { value: "NIO", label: "Córdoba nicaragüense" },
  { value: "PAB", label: "Balboa panameño" },
  { value: "COP", label: "Peso colombiano" },
  { value: "PEN", label: "Sol peruano" },
  { value: "CLP", label: "Peso chileno" },
  { value: "ARS", label: "Peso argentino" },
  { value: "UYU", label: "Peso uruguayo" },
  { value: "PYG", label: "Guaraní paraguayo" },
  { value: "BOB", label: "Boliviano" },
  { value: "DOP", label: "Peso dominicano" },
  { value: "VES", label: "Bolívar venezolano" },
  { value: "EUR", label: "Euro (€)" },
];

/**
 * Garantiza que el valor actual aparezca entre las opciones, aunque no esté en la
 * lista curada (p. ej. un negocio creado antes con otro país), para no perderlo al guardar.
 */
export function withCurrent(options: Option[], current: string | null | undefined): Option[] {
  if (!current || options.some((o) => o.value === current)) return options;
  return [{ value: current, label: current }, ...options];
}
