"use client";

import * as React from "react";

/**
 * Al cargar la semana actual, centra el scroll en el marcador de "ahora" (`targetId`) para no tener que bajar
 * manualmente cuando hay muchas citas. Se ejecuta una sola vez; si el marcador no existe (otra semana), no hace nada.
 */
export function ScrollToNow({ targetId }: { targetId: string }) {
  React.useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [targetId]);
  return null;
}
