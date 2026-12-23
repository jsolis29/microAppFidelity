import { devices, expect, test, type Page } from "@playwright/test";
import { waitForLink } from "./mailbox";

/**
 * La app se ve completa en un teléfono angosto: ningún campo provoca el zoom automático de iPhone (letra menor a
 * 16 px), ningún botón queda con zona táctil menor a 44 px y ninguna página se sale del ancho. Recorre los enlaces del panel, del super admin y las páginas públicas.
 */
const WIDTH = 360;
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@selloclub.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin-dev-password-1";
const run = Date.now().toString(36);
const slug = `movil-e2e-${run}`;
const ownerEmail = `owner-movil-${run}@e2e.local`;

async function problemsIn(page: Page): Promise<string[]> {
  return page.evaluate((width) => {
    const out: string[] = [];
    const name = (e: Element) => `${e.tagName.toLowerCase()}#${e.id || e.getAttribute("name") || e.textContent?.trim().slice(0, 30)}`;
    const skip = ["hidden", "checkbox", "radio", "file", "color", "submit", "button"];
    for (const e of document.querySelectorAll<HTMLInputElement>("input, select, textarea")) {
      const size = parseFloat(getComputedStyle(e).fontSize);
      if (!skip.includes(e.type) && size < 16) out.push(`campo con letra de ${size}px: ${name(e)}`);
    }
    // Zona táctil de 44 px: alto propio más lo que agregue un ::after posicionado (botones compactos). Un
    // checkbox o radio cuenta por su etiqueta; los enlaces dentro de un texto corrido no son botones.
    const targets = document.querySelectorAll<HTMLElement>("button, [role=button], summary, a, input[type=checkbox], input[type=radio]");
    for (const t of targets) {
      const e = t instanceof HTMLInputElement ? (t.closest("label") ?? t) : t;
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      if (r.width < 2 || r.height < 2 || cs.visibility === "hidden") continue;
      if (e.tagName === "A" && cs.display === "inline") continue;
      const after = getComputedStyle(e, "::after");
      const grow = after.position === "absolute" ? Math.max(0, -parseFloat(after.top) || 0) + Math.max(0, -parseFloat(after.bottom) || 0) : 0;
      if (r.height + grow < 43.5) out.push(`zona táctil de ${Math.round(r.height + grow)}px: ${name(e)}`);
    }
    if (document.documentElement.scrollWidth > width) {
      const wide = [...document.querySelectorAll("main *, body > *")].filter((e) => e.getBoundingClientRect().right > width + 1).slice(0, 4);
      out.push(`ancho ${document.documentElement.scrollWidth}px > ${width}px: ${wide.map(name).join(" | ")}`);
    }
    return out;
  }, WIDTH);
}

/** Recorre los enlaces internos bajo `prefix`; de cada tipo de página (sin ids ni filtros) visita una. */
async function crawl(page: Page, start: string[], prefix: RegExp) {
  const kind = (p: string) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
  const queue = [...start];
  const seen = new Set(queue.map(kind));
  const problems: string[] = [];
  while (queue.length) {
    const path = queue.shift()!;
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    problems.push(...(await problemsIn(page)).map((x) => `${kind(path)} → ${x}`));
    const links = await page.$$eval("a[href]", (as) => as.map((a) => new URL((a as HTMLAnchorElement).href)).filter((u) => u.origin === location.origin).map((u) => u.pathname));
    for (const l of links) {
      if (!prefix.test(l) || l.endsWith("/exportar") || seen.has(kind(l))) continue;
      seen.add(kind(l));
      queue.push(l);
    }
  }
  return { problems, visited: [...seen] };
}

test("en un teléfono no hay zoom automático, botones pequeños ni páginas más anchas que la pantalla", async ({ browser }) => {
  test.setTimeout(300_000);
  const phone = { ...devices["Pixel 7"], viewport: { width: WIDTH, height: 740 } };
  const admin = await (await browser.newContext(phone)).newPage();
  const owner = await (await browser.newContext(phone)).newPage();

  await admin.goto("/entrar");
  expect.soft(await problemsIn(admin)).toEqual([]);
  await admin.getByLabel("Correo electrónico").fill(ADMIN_EMAIL);
  await admin.getByLabel("Contraseña").fill(ADMIN_PASSWORD);
  await admin.getByRole("button", { name: "Entrar" }).click();
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.goto("/admin/negocios/nuevo");
  await admin.getByLabel("Nombre comercial").fill(`Barbería y Salón de Belleza Móvil ${run}`);
  await admin.getByLabel("Identificador público (slug)").fill(slug);
  await admin.getByLabel("Categoría").selectOption("BARBERSHOP");
  await admin.getByLabel("Correo del propietario").fill(ownerEmail);
  const t1 = Date.now();
  await admin.getByRole("button", { name: "Crear negocio" }).click();
  await expect(admin).toHaveURL(/\/admin\/negocios\/[0-9a-f-]{36}$/);
  const forAdmin = await crawl(admin, ["/admin", new URL(admin.url()).pathname], /^\/admin/);

  await owner.goto(await waitForLink(ownerEmail, t1));
  expect.soft(await problemsIn(owner)).toEqual([]);
  await owner.getByLabel("Tu nombre").fill("Olga Propietaria");
  await owner.getByLabel("Crea una contraseña").fill("clave-segura-e2e-123");
  await owner.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(owner).toHaveURL(new RegExp(`/panel/${slug}$`));
  await owner.goto(`/panel/${slug}/programas/nuevo`);
  await owner.getByLabel("Nombre del programa").fill("Corte gratis");
  await owner.getByLabel("Sellos requeridos").fill("5");
  await owner.getByLabel("Recompensa", { exact: true }).fill("1 corte gratis");
  await owner.getByLabel("Estado", { exact: true }).selectOption("ACTIVE");
  await owner.getByRole("button", { name: "Crear programa" }).click();
  await expect(owner).toHaveURL(/\/programas\/[0-9a-f-]{36}$/);
  const programId = new URL(owner.url()).pathname.split("/").at(-1)!;
  await owner.goto(`/panel/${slug}/barberia`);
  const newProfessional = owner.locator("details", { hasText: "Nuevo profesional" });
  await newProfessional.locator('input[name="name"]').fill("Bruno");
  await newProfessional.getByRole("button", { name: "Agregar" }).click();
  await expect(owner.getByRole("link", { name: "Horario" })).toBeVisible();

  await owner.getByRole("button", { name: "Crear enlace" }).click();
  const booking = new URL((await owner.getByTestId("booking-link").textContent())!).pathname;

  // Una clienta con consentimiento: su ficha trae tablas de historial.
  const customer = await (await browser.newContext(phone)).newPage();
  await customer.goto(`/n/${slug}`);
  const forPublic = await crawl(customer, [`/n/${slug}`, booking, "/", "/recuperar", "/mis-tarjetas/acceso", "/legal/privacidad"], /^\/(n\/movil|legal)/);
  await customer.goto(forPublic.visited.find((p) => p.includes("/p/"))!.replace(":id", programId));
  await customer.getByLabel("Tu nombre").fill("María Fernanda de los Ángeles");
  await customer.getByLabel("Correo electrónico").fill(`cliente-movil-con-correo-largo-${run}@e2e.local`);
  await customer.getByLabel("Teléfono (opcional)").fill("8888-1234");
  await customer.getByLabel(/Acepto los/).check();
  await customer.getByLabel(/Acepto recibir promociones/).check();
  await customer.getByRole("button", { name: "Obtener mi tarjeta" }).click();
  await expect(customer).toHaveURL(/\/mis-tarjetas\/[0-9a-f-]{36}/);
  const forCustomer = await crawl(customer, ["/mis-tarjetas"], /^\/mis-tarjetas\/[0-9a-f-]{36}$/);

  const base = `/panel/${slug}`;
  const forOwner = await crawl(
    owner,
    [base, `${base}/configuracion`, `${base}/equipo`, `${base}/clientes`, `${base}/reportes`, `${base}/promociones`, `${base}/agenda/nueva`, `${base}/agenda/sin-cita`, "/cuenta"],
    new RegExp(`^${base}(/|$)`),
  );

  // Que el recorrido no se quede corto sin avisar.
  expect(forOwner.visited.length).toBeGreaterThan(15);
  expect(forOwner.visited).toContain(`${base}/clientes/:id`);
  expect(forCustomer.visited).toContain("/mis-tarjetas/:id");
  expect.soft([...forAdmin.problems, ...forOwner.problems, ...forPublic.problems, ...forCustomer.problems]).toEqual([]);
});
