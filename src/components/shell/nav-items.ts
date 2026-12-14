/**
 * Elección pura de los accesos de la barra inferior del celular (sin React, probada en tests/unit).
 * La barra tiene 5 casillas: si todo el menú cabe, se muestra completo; si no, 4 accesos + "Más",
 * que abre el menú completo.
 */

export interface NavItemLike {
  href: string;
  primary?: boolean;
}

export const BOTTOM_NAV_SLOTS = 5;

export function mobileNavItems<T extends NavItemLike>(nav: T[], preferredHrefs: string[] = []): { items: T[]; more: boolean } {
  if (nav.length <= BOTTOM_NAV_SLOTS) return { items: centerPrimary([...nav]), more: false };
  const slots = BOTTOM_NAV_SLOTS - 1;
  const picked: T[] = [];
  for (const href of preferredHrefs) {
    const item = nav.find((n) => n.href === href);
    if (item && !picked.includes(item) && picked.length < slots) picked.push(item);
  }
  for (const item of nav) if (picked.length < slots && !picked.includes(item)) picked.push(item);
  return { items: centerPrimary(picked), more: true };
}

/** El acceso destacado (Escanear) va al centro de la barra de 5: posición 2. */
function centerPrimary<T extends NavItemLike>(items: T[]): T[] {
  const idx = items.findIndex((n) => n.primary);
  if (idx >= 0 && idx !== 2 && items.length >= 3) items.splice(2, 0, items.splice(idx, 1)[0]!);
  return items;
}

/** Accesos preferidos del panel de un negocio (en orden). */
export function businessMobileHrefs(base: string, barbershop: boolean): string[] {
  return barbershop
    ? [base, `${base}/agenda`, `${base}/escanear`, `${base}/clientes`]
    : [base, `${base}/escanear`, `${base}/clientes`, `${base}/programas`];
}
