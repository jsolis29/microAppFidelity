/**
 * Contenido de los pases, independiente de la plataforma (funciones puras, testeables).
 * Apple y Google NO admiten HTML: la tarjeta se expresa con sus campos nativos
 * (sellos como texto "6 / 10", recompensa, estado, QR con el código opaco).
 */
export interface PassSource {
  card: { id: string; publicCode: string; status: "ACTIVE" | "COMPLETED" | "EXPIRED" | "REVOKED"; stampCount: number; cycle: number };
  program: { id: string; name: string; stampsRequired: number; rewardDescription: string; terms: string | null; stampIcon: string };
  business: { id: string; name: string; primaryColor: string; secondaryColor: string };
  customerName: string;
  rewardAvailable: boolean;
}

export const STATUS_TEXT: Record<PassSource["card"]["status"], string> = {
  ACTIVE: "Activa",
  COMPLETED: "Completada",
  EXPIRED: "Vencida",
  REVOKED: "Revocada",
};

export function stampsText(s: PassSource) {
  return `${s.card.stampCount} / ${s.program.stampsRequired}`;
}

/** Fila de sellos en texto, p. ej. "☕☕☕○○○" (máx. 20 símbolos). */
export function stampRow(s: PassSource) {
  const n = Math.min(s.program.stampsRequired, 20);
  const filled = Math.min(s.card.stampCount, n);
  return s.program.stampIcon.repeat(filled) + "○".repeat(n - filled);
}

export function statusLine(s: PassSource) {
  if (s.card.status !== "ACTIVE") return STATUS_TEXT[s.card.status];
  return s.rewardAvailable ? "¡Recompensa disponible!" : "Activa";
}

export function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

export function readableOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111827" : "#FFFFFF";
}
