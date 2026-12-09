/**
 * Qué botón de wallet mostrar según el celular del cliente.
 * Apple Wallet solo existe en iPhone; Google Wallet solo guarda pases en Android.
 * En computadoras o dispositivos no reconocidos se ofrecen ambos.
 */

export type DevicePlatform = "ios" | "android" | "other";
export type WalletKind = "apple" | "google";

export function detectPlatform(userAgent: string | null | undefined): DevicePlatform {
  const ua = userAgent ?? "";
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  return "other";
}

/**
 * `primary`: botones destacados (los del celular del cliente).
 * `others`: wallets configurados que no corresponden a este celular, por si lo abre en otro dispositivo.
 */
export function walletChoices(platform: DevicePlatform, available: Record<WalletKind, boolean>): { primary: WalletKind[]; others: WalletKind[] } {
  const enabled = (["apple", "google"] as const).filter((w) => available[w]);
  const native: WalletKind[] = platform === "ios" ? ["apple"] : platform === "android" ? ["google"] : ["apple", "google"];
  return {
    primary: enabled.filter((w) => native.includes(w)),
    others: enabled.filter((w) => !native.includes(w)),
  };
}
