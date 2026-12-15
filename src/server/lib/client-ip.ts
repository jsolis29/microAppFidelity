import { isIP } from "node:net";

/**
 * IP del visitante a partir de X-Forwarded-For.
 *
 * Cada proxy AGREGA al final la IP de quien se conectó a él; lo que está antes lo escribe el visitante y puede ser
 * falso. Por eso se cuenta desde la derecha: con un proxy de confianza (`trustedHops` = 1) es la última entrada.
 */
export function clientIp(forwardedFor: string | null, trustedHops: number): string | null {
  const chain = (forwardedFor ?? "").split(",").map((s) => s.trim());
  const ip = chain.at(-trustedHops) ?? chain[0] ?? "";
  return isIP(ip) ? ip : null;
}

/**
 * Clave para limitar por IP. En IPv6 se usa el prefijo /64: a una sola conexión le asignan el bloque entero y
 * podría cambiar de dirección en cada intento.
 */
export function ipKey(ip: string | null | undefined): string {
  if (!ip) return "unknown";
  if (isIP(ip) !== 6) return ip;
  const full = new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1);
  const [head = "", tail] = full.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  // ::ffff:a.b.c.d es una dirección IPv4: no se agrupa con las demás.
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") return full;
  return `${groups.slice(0, 4).join(":")}::/64`;
}
