import { describe, expect, it } from "vitest";
import {
  campaignMetrics,
  canApply,
  isQuietHours,
  maskPhone,
  MAX_RECIPIENTS_PER_CAMPAIGN,
  RECIPIENT_STATUSES,
  sendCountText,
  undoDeadline,
  undoProblem,
  undoTarget,
  UNDO_WINDOW_MS,
  withinUndoWindow,
  type RecipientAction,
  type RecipientStatus,
} from "@/server/modules/messaging/send-domain";

const T0 = new Date("2026-12-15T15:00:00.000Z");
const plus = (ms: number) => new Date(T0.getTime() + ms);

describe("transiciones de un destinatario (PRO-RN-15 a 17)", () => {
  const allowed: Record<RecipientAction, RecipientStatus[]> = {
    OPEN: ["PENDING", "OPENED"],
    SKIP: ["PENDING", "OPENED"],
    // CA-PRO-06 / PRO-RN-17: "Lo envié" solo después de abrir.
    MARK_SENT: ["OPENED"],
    UNDO: ["MARKED_SENT", "SKIPPED"],
  };
  for (const [action, ok] of Object.entries(allowed) as [RecipientAction, RecipientStatus[]][]) {
    it(`${action} solo desde ${ok.join(", ")}`, () => {
      for (const st of RECIPIENT_STATUSES) expect(canApply(action, st), `${action} desde ${st}`).toBe(ok.includes(st));
    });
  }

  it("EXCLUDED es terminal: no admite ninguna acción", () => {
    for (const a of ["OPEN", "SKIP", "MARK_SENT", "UNDO"] as const) expect(canApply(a, "EXCLUDED")).toBe(false);
  });

  it("deshacer vuelve al estado anterior", () => {
    expect(undoTarget({ status: "MARKED_SENT", openedAt: T0, markedSentAt: T0, skippedAt: null })).toBe("OPENED");
    expect(undoTarget({ status: "SKIPPED", openedAt: T0, markedSentAt: null, skippedAt: T0 })).toBe("OPENED");
    expect(undoTarget({ status: "SKIPPED", openedAt: null, markedSentAt: null, skippedAt: T0 })).toBe("PENDING");
  });
});

describe("ventana para deshacer (PRO-RN-16: 10 minutos)", () => {
  it("es [marca, marca + 10 min): a los 10 minutos exactos ya no se deshace", () => {
    expect(UNDO_WINDOW_MS).toBe(600_000);
    expect(withinUndoWindow(T0, T0)).toBe(true);
    expect(withinUndoWindow(T0, plus(UNDO_WINDOW_MS - 1))).toBe(true);
    expect(withinUndoWindow(T0, plus(UNDO_WINDOW_MS))).toBe(false);
    expect(withinUndoWindow(T0, plus(60 * 60_000))).toBe(false);
  });

  it("una marca 'en el futuro' (relojes mezclados) no se acepta como dentro de la ventana", () => {
    expect(withinUndoWindow(plus(1_000), T0)).toBe(false);
  });

  it("undoProblem distingue 'nada que deshacer' de 'ventana cerrada'", () => {
    const sent = { status: "MARKED_SENT" as const, openedAt: T0, markedSentAt: T0, skippedAt: null };
    expect(undoProblem(sent, plus(5 * 60_000))).toBeNull();
    expect(undoProblem(sent, plus(10 * 60_000))).toBe("WINDOW_CLOSED");
    expect(undoProblem({ status: "OPENED", openedAt: T0, markedSentAt: null, skippedAt: null }, T0)).toBe("NOT_UNDOABLE");
    expect(undoProblem({ status: "PENDING", openedAt: null, markedSentAt: null, skippedAt: null }, T0)).toBe("NOT_UNDOABLE");
    const skipped = { status: "SKIPPED" as const, openedAt: null, markedSentAt: null, skippedAt: T0 };
    expect(undoProblem(skipped, plus(9 * 60_000))).toBeNull();
    expect(undoDeadline(skipped)).toEqual(plus(UNDO_WINDOW_MS));
  });
});

describe("horario de contacto (PRO-RN-29: aviso entre las 20:00 y las 8:00 del negocio)", () => {
  // Costa Rica = UTC−6 sin horario de verano.
  const cr = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00-06:00`);
  it("bordes en la zona del negocio", () => {
    expect(isQuietHours(cr("19:59"), "America/Costa_Rica")).toBe(false);
    expect(isQuietHours(cr("20:00"), "America/Costa_Rica")).toBe(true);
    expect(isQuietHours(cr("23:30"), "America/Costa_Rica")).toBe(true);
    expect(isQuietHours(cr("00:00"), "America/Costa_Rica")).toBe(true);
    expect(isQuietHours(cr("07:59"), "America/Costa_Rica")).toBe(true);
    expect(isQuietHours(cr("08:00"), "America/Costa_Rica")).toBe(false);
    expect(isQuietHours(cr("12:00"), "America/Costa_Rica")).toBe(false);
  });

  it("usa la zona del negocio, no la del servidor", () => {
    const morningCr = new Date("2026-12-15T15:00:00Z"); // 09:00 en Costa Rica, 00:00 en Tokio
    expect(isQuietHours(morningCr, "America/Costa_Rica")).toBe(false);
    expect(isQuietHours(morningCr, "Asia/Tokyo")).toBe(true);
    expect(isQuietHours(new Date("2026-12-15T03:00:00Z"), "America/Costa_Rica")).toBe(true); // 21:00
  });
});

describe("número enmascarado (F-PRO-2)", () => {
  it("Costa Rica: +506 •••• 1234", () => {
    expect(maskPhone("+50688881234")).toBe("+506 •••• 1234");
  });
  it("otros países: solo los 4 últimos dígitos; sin número: —", () => {
    expect(maskPhone("+5491123456789")).toBe("•••• 6789");
    expect(maskPhone(null)).toBe("—");
    expect(maskPhone("+50688881234")).not.toContain("8888");
  });
});

describe("métricas honestas (PRO-RN-19, CA-PRO-07)", () => {
  it("un OPENED cuenta en abiertos y no en marcados como enviados", () => {
    const m = campaignMetrics({ PENDING: 3, OPENED: 2, MARKED_SENT: 4, SKIPPED: 1, EXCLUDED: 2 }, 7);
    expect(m).toEqual({ prepared: 12, opened: 7, markedSent: 4, skippedOrExcluded: 3, skipped: 1, excluded: 2, openedUnconfirmed: 2, remaining: 5 });
  });
  it("el tope por campaña es 100 (PRO-RN-14)", () => {
    expect(MAX_RECIPIENTS_PER_CAMPAIGN).toBe(100);
  });
});

describe("sendCountText (singular con 1)", () => {
  it("con 1 no dice \"1 clientes\" ni \"1 destinatarios\"", () => {
    expect(sendCountText("prepareConfirmTitle", 1)).toBe("¿Preparar el envío a 1 cliente?");
    expect(sendCountText("prepared", 1)).toBe("Envío preparado: 1 destinatario");
    expect(sendCountText("closeOpenedWarning", 1)).toMatch(/^Tienes 1 chat abierto sin confirmar: cuenta /);
  });
  it("con 0 o más de 1 usa el plural con el número", () => {
    expect(sendCountText("prepareConfirmTitle", 3)).toBe("¿Preparar el envío a 3 clientes?");
    expect(sendCountText("prepared", 100)).toBe("Envío preparado: 100 destinatarios");
    expect(sendCountText("closeOpenedWarning", 2)).toMatch(/^Tienes 2 chats abiertos sin confirmar: cuentan /);
  });
});
