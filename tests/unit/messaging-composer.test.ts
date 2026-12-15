import { describe, expect, it } from "vitest";
import { zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import {
  checkTemplate,
  composerProblemMessage,
  customerFirstName,
  expiryLabel,
  MESSAGE_MAX,
  messageFooter,
  normalizeTemplate,
  renderMessage,
  validateTemplate,
  waMeUrl,
  worstCaseLength,
  WORST_CASE_CUSTOMER_NAME,
  type MessageContext,
} from "@/server/modules/messaging/composer-domain";
import { campaignMessageSchema } from "@/server/modules/messaging/schemas";
import { firstName } from "@/server/modules/messaging/segments-domain";

const TZ = "America/Costa_Rica";
/** Fin exclusivo: 00:00 local del 25 de diciembre → el último día válido es el 24. */
const ENDS_AT = zonedTimeToUtc("2026-12-25", 0, TZ);

const ctx: MessageContext = {
  customerName: "Ana María Pérez",
  businessName: "Barbería El Clásico",
  promotionName: "Diciembre feliz",
  benefit: "15 % de descuento",
  expiryLabel: expiryLabel(ENDS_AT, TZ),
};
const FOOTER = "\n\nResponde BAJA si no quieres recibir más promociones de Barbería El Clásico.";

function text(template: string, over: Partial<MessageContext> = {}) {
  const r = renderMessage(template, { ...ctx, ...over });
  if (!r.ok) throw new Error(`esperaba ok: ${JSON.stringify(r.problem)}`);
  return r.text;
}
function problem(template: string, over: Partial<MessageContext> = {}) {
  const r = renderMessage(template, { ...ctx, ...over });
  if (r.ok) throw new Error("esperaba un problema");
  return r.problem;
}

describe("renderMessage: variables (PRO-RN-08)", () => {
  it("{nombre_cliente}: solo el primer nombre", () => {
    expect(text("Hola {nombre_cliente}.")).toBe(`Hola Ana.${FOOTER}`);
  });

  it("{nombre_negocio}, {nombre_promocion} y {beneficio}", () => {
    expect(text("En {nombre_negocio}: {nombre_promocion}, {beneficio}.")).toBe(
      `En Barbería El Clásico: Diciembre feliz, 15 % de descuento.${FOOTER}`,
    );
  });

  it("{fecha_vencimiento}: último día válido (endsAt es exclusivo) como 'd de MMMM' en la zona del negocio", () => {
    expect(text("Vence el {fecha_vencimiento}.")).toBe(`Vence el 24 de diciembre.${FOOTER}`);
    // 00:00 local del 1 de marzo → 28 de febrero, aunque en UTC ya sean las 06:00 del 1 de marzo.
    expect(expiryLabel(zonedTimeToUtc("2027-03-01", 0, TZ), TZ)).toBe("28 de febrero");
    expect(expiryLabel(zonedTimeToUtc("2027-01-01", 0, TZ), TZ)).toBe("31 de diciembre");
    expect(expiryLabel(null, TZ)).toBeNull();
  });

  it("repite variables y reemplaza en una sola pasada (un valor con llaves no se vuelve a expandir)", () => {
    expect(text("{nombre_cliente} {nombre_cliente}, hola", { customerName: "{beneficio}" })).toBe(`{beneficio} {beneficio}, hola${FOOTER}`);
  });

  it("conserva saltos de línea y emojis del mensaje", () => {
    expect(text("Hola {nombre_cliente} 💈\n¡Te esperamos!")).toBe(`Hola Ana 💈\n¡Te esperamos!${FOOTER}`);
  });
});

describe("errores del compositor (PRO-07, CA-PRO-05, PRO-RN-09, PRO-RN-10)", () => {
  it("CA-PRO-05: variable desconocida → 'Variable desconocida: {descuento}'", () => {
    const p = problem("Hola {nombre_cliente}, tienes {descuento}.");
    expect(p).toEqual({ code: "UNKNOWN_VARIABLE", variable: "{descuento}" });
    expect(composerProblemMessage(p)).toBe("Variable desconocida: {descuento}");
    // Mayúsculas, espacios o llaves vacías tampoco son variables.
    expect(problem("Hola {Nombre_Cliente}")).toEqual({ code: "UNKNOWN_VARIABLE", variable: "{Nombre_Cliente}" });
    expect(problem("Hola { nombre_cliente }")).toEqual({ code: "UNKNOWN_VARIABLE", variable: "{ nombre_cliente }" });
    expect(problem("Hola {}")).toEqual({ code: "UNKNOWN_VARIABLE", variable: "{}" });
  });

  it("llaves sueltas o dobles son un error (nunca sale una llave literal)", () => {
    expect(problem("Hola {nombre_cliente")).toEqual({ code: "UNBALANCED_BRACES" });
    expect(problem("Hola nombre_cliente}")).toEqual({ code: "UNBALANCED_BRACES" });
    expect(problem("Hola {{nombre_cliente}}")).toEqual({ code: "UNBALANCED_BRACES" });
  });

  it("PRO-RN-09: {fecha_vencimiento} sin fecha de fin → el error del PO en 'tú'", () => {
    const p = problem("Vence el {fecha_vencimiento}. ¡Ven!", { expiryLabel: null });
    expect(p).toEqual({ code: "NO_END_DATE" });
    expect(composerProblemMessage(p)).toBe("Esta promoción no vence: quita {fecha_vencimiento} o agrega una fecha de fin");
    // Sin la variable, una promoción sin fin se renderiza bien.
    expect(text("Hola {nombre_cliente}", { expiryLabel: null })).toBe(`Hola Ana${FOOTER}`);
  });

  it("PRO-RN-10: vacío o solo variables no se permite", () => {
    expect(problem("")).toEqual({ code: "EMPTY" });
    expect(problem("   \n ")).toEqual({ code: "EMPTY" });
    expect(problem("{nombre_cliente}")).toEqual({ code: "VARIABLES_ONLY" });
    expect(problem("{nombre_cliente}, {beneficio}!! 🎉")).toEqual({ code: "VARIABLES_ONLY" });
    expect(composerProblemMessage({ code: "VARIABLES_ONLY" })).toMatch(/más que variables/);
  });

  it("PRO-RN-10: máximo 600 caracteres renderizados, contando el pie", () => {
    const footerLen = FOOTER.length;
    const fits = "x".repeat(MESSAGE_MAX - footerLen);
    expect(text(fits)).toHaveLength(MESSAGE_MAX);
    const p = problem(`${fits}y`);
    expect(p).toEqual({ code: "TOO_LONG", length: MESSAGE_MAX + 1 });
    expect(composerProblemMessage(p)).toBe(
      "Con el pie de baja y un nombre largo, el mensaje llega a 601 caracteres. El máximo es 600: acórtalo.",
    );
  });

  it("checkTemplate respeta el orden: desconocida antes que llaves y que 'solo variables'", () => {
    expect(checkTemplate("{x} {", { hasEndDate: true })).toEqual({ code: "UNKNOWN_VARIABLE", variable: "{x}" });
    expect(checkTemplate("Hola", { hasEndDate: false })).toBeNull();
  });
});

describe("peor caso del largo: nombre de cliente de 40 caracteres", () => {
  const promo = { businessName: ctx.businessName, promotionName: ctx.promotionName, benefit: ctx.benefit, expiryLabel: ctx.expiryLabel };

  it("valida con el nombre más largo que puede dejar firstName (40)", () => {
    expect(WORST_CASE_CUSTOMER_NAME).toHaveLength(40);
    expect(firstName(WORST_CASE_CUSTOMER_NAME)).toBe(WORST_CASE_CUSTOMER_NAME);
    // Con "Ana" (3) cabe justo; con el peor caso (40) se pasa por 37: se rechaza al guardar.
    const template = `{nombre_cliente} ${"x".repeat(MESSAGE_MAX - FOOTER.length - 4)}`;
    expect(text(template)).toHaveLength(MESSAGE_MAX);
    expect(worstCaseLength(template, promo)).toBe(MESSAGE_MAX + 37);
    expect(validateTemplate(template, promo)).toEqual({ code: "TOO_LONG", length: MESSAGE_MAX + 37 });
  });

  it("ningún nombre real supera el peor caso validado", () => {
    const template = `Hola {nombre_cliente}, ${"x".repeat(400)}`;
    const worst = worstCaseLength(template, promo)!;
    for (const name of ["Ana", "Maximiliano Alessandro", "Ñ".repeat(200), `${"👨‍👩‍👧".repeat(30)}`, "a‮b".repeat(50)]) {
      expect(text(template, { customerName: name }).length).toBeLessThanOrEqual(worst);
    }
  });

  it("worstCaseLength es null si la plantilla tiene otro problema", () => {
    expect(worstCaseLength("{descuento} hola", promo)).toBeNull();
  });
});

describe("{nombre_cliente}: truncado y caracteres de control (PRO-RN-13)", () => {
  it("quita caracteres de control y de formato (incluido el override bidireccional)", () => {
    expect(customerFirstName("Jo\u0000s\u0007é López")).toBe("José");
    expect(customerFirstName("‮Ana​")).toBe("Ana");
    expect(text("Hola {nombre_cliente}", { customerName: "Lu\nis\tPérez" })).toBe(`Hola Lu${FOOTER}`);
  });

  it("trunca a 40 caracteres sin partir un emoji", () => {
    expect(customerFirstName("x".repeat(60))).toHaveLength(40);
    const name = `${"a".repeat(39)}😀`; // el emoji ocupa las posiciones 40 y 41
    expect(customerFirstName(name)).toBe("a".repeat(39));
    expect(() => encodeURIComponent(customerFirstName(name))).not.toThrow();
  });

  it("nombre vacío tras limpiarlo → 'cliente'", () => {
    expect(customerFirstName("  \u0000 ")).toBe("cliente");
  });

  it("los demás valores quedan en una sola línea, sin caracteres de control", () => {
    expect(text("Promo: {nombre_promocion}", { promotionName: "2x1\n\u0007martes" }).startsWith("Promo: 2x1 martes\n\n")).toBe(true);
  });
});

describe("pie de baja fijo (PRO-RN-11)", () => {
  it("siempre se agrega al final, en 'tú', con el nombre del negocio", () => {
    expect(messageFooter("Café Sol")).toBe("Responde BAJA si no quieres recibir más promociones de Café Sol.");
    expect(text("Hola").endsWith(FOOTER)).toBe(true);
    expect(text("Hola\n\n\n").endsWith(`Hola${FOOTER}`)).toBe(true);
  });
});

describe("normalizeTemplate y campaignMessageSchema", () => {
  it("unifica saltos de línea y quita caracteres de control (menos \\n y \\t)", () => {
    expect(normalizeTemplate("  Hola\r\nmundo\r\u0000!\t ok  ")).toBe("Hola\nmundo\n!\t ok");
  });

  it("vacío o de más de 600 caracteres se rechaza", () => {
    expect(campaignMessageSchema.safeParse({ messageTemplate: "  " }).success).toBe(false);
    expect(campaignMessageSchema.safeParse({}).success).toBe(false);
    expect(campaignMessageSchema.safeParse({ messageTemplate: "x".repeat(601) }).success).toBe(false);
    expect(campaignMessageSchema.parse({ messageTemplate: " Hola\r\n" }).messageTemplate).toBe("Hola");
  });
});

describe("waMeUrl (PRO-RN-13, CA-PRO-14)", () => {
  it("arma https://wa.me/<número sin +>?text=… con encodeURIComponent", () => {
    expect(waMeUrl("+50688881234", "Hola")).toBe("https://wa.me/50688881234?text=Hola");
  });

  it("escapa emojis, saltos de línea, & y otros caracteres especiales", () => {
    const url = waMeUrl("+50688881234", "Hola Ana 💈\n2x1 & más? #promo 100%");
    expect(url).toBe("https://wa.me/50688881234?text=Hola%20Ana%20%F0%9F%92%88%0A2x1%20%26%20m%C3%A1s%3F%20%23promo%20100%25");
    expect(new URL(url).searchParams.get("text")).toBe("Hola Ana 💈\n2x1 & más? #promo 100%");
  });

  it("funciona con un mensaje renderizado completo", () => {
    const url = waMeUrl("+50688881234", text("Hola {nombre_cliente} 💈\n{beneficio} & más"));
    expect(new URL(url).searchParams.get("text")).toBe(`Hola Ana 💈\n15 % de descuento & más${FOOTER}`);
  });

  it("rechaza un número que no está en E.164", () => {
    expect(() => waMeUrl("8888-1234", "Hola")).toThrow(RangeError);
    expect(() => waMeUrl("50688881234", "Hola")).toThrow(RangeError);
  });
});
