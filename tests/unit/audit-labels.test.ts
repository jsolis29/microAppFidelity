import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_LABELS } from "@/components/audit/audit-table";

const SERVER = path.resolve(__dirname, "../../src/server");

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return files(full);
    return /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const ACTION = /^[a-z_]+\.[a-z_]+$/;

/**
 * Acciones de auditoría usadas en src/server: literales en `action: …` (incluidas las ternarias) y los valores de
 * los mapas `AUDIT_ACTION` (estado → acción). Las plantillas (`business.${kind}_updated`) se listan aparte.
 */
function auditActions(): Set<string> {
  const found = new Set<string>();
  for (const f of files(SERVER)) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/\baction:([^,}\n]*)/g)) {
      for (const q of m[1]!.matchAll(/"([^"]+)"/g)) if (ACTION.test(q[1]!)) found.add(q[1]!);
    }
    const map = src.match(/const AUDIT_ACTION[^{]*\{([^}]*)\}/);
    if (map) for (const q of map[1]!.matchAll(/:\s*"([^"]+)"/g)) if (ACTION.test(q[1]!)) found.add(q[1]!);
  }
  // Plantilla en businesses/service.ts: `business.${kind}_updated` con kind = logo | icon.
  for (const kind of ["logo", "icon"]) found.add(`business.${kind}_updated`);
  return found;
}

describe("etiquetas de auditoría", () => {
  it("encuentra las acciones (la búsqueda no está vacía)", () => {
    const actions = auditActions();
    expect(actions.size).toBeGreaterThan(40);
    for (const a of ["contact_exclusion.added", "promotion.paused", "appointment.no_show", "consent.withdrawn"]) expect(actions).toContain(a);
  });

  it("toda acción auditada en src/server tiene etiqueta en español", () => {
    const missing = [...auditActions()].filter((a) => !ACTION_LABELS[a]).sort();
    expect(missing).toEqual([]);
  });
});
