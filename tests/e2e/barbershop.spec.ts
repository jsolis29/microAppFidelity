import { expect, test, type Page } from "@playwright/test";
import { waitForLink } from "./mailbox";

/**
 * Barbería (§1.7.9 del PO): crear cita → completar → dar sello → la tarjeta del cliente suma 1 sello.
 * Mismo entorno que full-flow.spec.ts (dev server + BD sembrada + buzón de .data/dev-mail).
 * El barbero trabaja todos los días de 00:00 a 23:55 y el servicio dura 15 min, así siempre hay un horario
 * "ahora" que ya se puede completar (desde 30 min antes del inicio). Entre 23:40 y 24:00 (hora del negocio)
 * no queda horario ese día y la prueba no aplica.
 */
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@miclubcr.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin-dev-password-1";
const run = Date.now().toString(36);
const slug = `barberia-e2e-${run}`;
const ownerEmail = `owner-barber-${run}@e2e.local`;
const customerName = `Bárbara ${run}`;
const customerEmail = `cliente-barber-${run}@e2e.local`;
const PASSWORD = "clave-segura-e2e-123";
const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

async function login(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("barbería: cita → completar → dar sello → +1 sello en la tarjeta", async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const owner = await (await browser.newContext()).newPage();
  const customer = await (await browser.newContext()).newPage();

  // 1. Super admin crea la barbería
  await login(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.goto("/admin/negocios/nuevo");
  await admin.getByLabel("Nombre comercial").fill(`Barbería E2E ${run}`);
  await admin.getByLabel("Identificador público (slug)").fill(slug);
  await admin.getByLabel("Categoría").selectOption("BARBERSHOP");
  await admin.getByLabel("Correo del propietario").fill(ownerEmail);
  const t1 = Date.now();
  await admin.getByRole("button", { name: "Crear negocio" }).click();
  await expect(admin).toHaveURL(/\/admin\/negocios\/[0-9a-f-]{36}$/);

  // 2. El propietario acepta la invitación y crea el programa
  await owner.goto(await waitForLink(ownerEmail, t1));
  await owner.getByLabel("Tu nombre").fill("Pablo Propietario");
  await owner.getByLabel("Crea una contraseña").fill(PASSWORD);
  await owner.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(owner).toHaveURL(new RegExp(`/panel/${slug}$`));

  await owner.goto(`/panel/${slug}/programas/nuevo`);
  await owner.getByLabel("Nombre del programa").fill("Corte gratis");
  await owner.getByLabel("Sellos requeridos").fill("5");
  await owner.getByLabel("Recompensa", { exact: true }).fill("1 corte gratis");
  await owner.getByLabel("Estado", { exact: true }).selectOption("ACTIVE");
  await owner.getByRole("button", { name: "Crear programa" }).click();
  await expect(owner).toHaveURL(/\/programas\/[0-9a-f-]{36}$/);

  // 3. Barbero, servicio y horario
  await owner.goto(`/panel/${slug}/barberia`);
  const newProfessional = owner.locator("details", { hasText: "Nuevo profesional" });
  await newProfessional.locator('input[name="name"]').fill("Bruno");
  await newProfessional.getByRole("button", { name: "Agregar" }).click();
  await expect(owner.getByRole("link", { name: "Horario" })).toBeVisible();

  await owner.goto(`/panel/${slug}/barberia`);
  const newService = owner.locator("details", { hasText: "Nuevo servicio" });
  if ((await newService.getAttribute("open")) === null) await newService.locator("summary").click();
  // Por nombre de campo: los ids de Field son `f-<name>` y el formulario del barbero ya usa `f-name` en esta página.
  await newService.locator('input[name="name"]').fill("Corte rápido");
  await newService.locator('input[name="durationMinutes"]').fill("15");
  await newService.locator('input[name="price"]').fill("5000");
  await newService.getByRole("button", { name: "Agregar" }).click();
  await expect(owner.getByText(/15 min ·/)).toBeVisible();

  await owner.getByRole("link", { name: "Horario" }).click();
  await expect(owner).toHaveURL(/\/barberia\/[0-9a-f-]{36}$/);
  for (const day of WEEKDAYS) {
    await owner.getByRole("listitem").filter({ hasText: day }).getByRole("button", { name: "Agregar turno" }).click();
    await owner.getByLabel(`${day} Desde`, { exact: true }).fill("00:00");
    await owner.getByLabel(`${day} Hasta`, { exact: true }).fill("23:55");
  }
  await owner.getByRole("button", { name: "Guardar horario" }).click();
  await expect(owner.getByText("Horario guardado")).toBeVisible();

  // 4. El cliente obtiene su tarjeta
  await customer.goto(`/n/${slug}`);
  await customer.getByRole("link", { name: "Obtener mi tarjeta" }).click();
  await customer.getByLabel("Tu nombre").fill(customerName);
  await customer.getByLabel("Correo electrónico").fill(customerEmail);
  await customer.getByLabel(/Acepto los/).check();
  await customer.getByRole("button", { name: "Obtener mi tarjeta" }).click();
  await expect(customer).toHaveURL(/\/mis-tarjetas\/[0-9a-f-]{36}\?nueva=1$/);
  await expect(customer.getByRole("img", { name: /0 de 5 sellos/ })).toBeVisible();

  // 5. El propietario agenda la cita del cliente registrado en el primer horario libre de hoy
  await owner.goto(`/panel/${slug}/agenda/nueva`);
  const service = owner.getByRole("combobox", { name: "Servicio" });
  await service.selectOption((await service.getByRole("option", { name: /Corte rápido/ }).getAttribute("value"))!);
  await owner.getByRole("button", { name: /^\d{2}:\d{2}$/ }).first().click();
  await owner.getByLabel("Buscar cliente (nombre, teléfono o correo)").fill(run);
  await owner.getByRole("button", { name: new RegExp(customerName) }).click();
  await owner.getByRole("button", { name: "Agendar cita" }).click();
  await expect(owner).toHaveURL(new RegExp(`/panel/${slug}/agenda(\\?|$)`));
  await expect(owner.getByText(customerName)).toBeVisible();
  // Tras agendar se ve el día de la cita; desde el menú, la agenda abre en la semana.
  await expect(owner.getByRole("link", { name: "Día", exact: true })).toHaveAttribute("aria-current", /.+/);
  const dayUrl = owner.url();
  await owner.goto(`/panel/${slug}/agenda`);
  await expect(owner.getByRole("link", { name: "Semana", exact: true })).toHaveAttribute("aria-current", /.+/);
  await owner.goto(dayUrl);

  // 6. Completar (visita) y dar sello (modo por defecto: OFFER)
  await owner.getByRole("button", { name: "Completar", exact: true }).first().click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Completar", exact: true }).click();
  await expect(owner.getByText("Visita registrada")).toBeVisible();
  await owner.getByRole("button", { name: "Dar sello" }).click();
  await expect(owner.getByText("Sello registrado")).toBeVisible();

  // 7. La tarjeta del cliente suma el sello
  await customer.reload();
  await expect(customer.getByRole("img", { name: /1 de 5 sellos/ })).toBeVisible();

  // 8. El super admin activa WhatsApp en modo simulado (no envía nada)
  const businessUrl = admin.url();
  await admin.getByLabel("Modo", { exact: true }).selectOption("SIMULATED");
  await admin.getByRole("button", { name: "Guardar WhatsApp" }).click();
  await expect(admin.getByText("WhatsApp guardado")).toBeVisible();

  // 9. Cita que se repite cada 15 días durante 1 año: se ven las fechas antes de guardar y se cancela completa
  await owner.goto(`/panel/${slug}/agenda/nueva`);
  await service.selectOption((await service.getByRole("option", { name: /Corte rápido/ }).getAttribute("value"))!);
  const tomorrow = new Date(Date.parse(`${await owner.getByLabel("Fecha", { exact: true }).inputValue()}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  await owner.getByLabel("Fecha", { exact: true }).fill(tomorrow);
  await owner.getByRole("button", { name: "10:00", exact: true }).click();
  await owner.getByLabel("Cada cuánto").selectOption({ label: "Cada 15 días" });
  await expect(owner.getByText(/Se agendan 2[67] citas a la misma hora/)).toBeVisible();
  await owner.getByRole("button", { name: "Cliente sin registro" }).click();
  await owner.getByLabel("Nombre", { exact: true }).fill(`Fijo ${run}`);
  await owner.getByLabel("Teléfono (opcional)").fill("+506 8888 1234");
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/recurrente-nueva.png`, fullPage: true });
  await owner.getByRole("button", { name: /^Agendar 2[67] citas$/ }).click();
  await expect(owner.getByText(`Fijo ${run}`)).toBeVisible();
  await expect(owner.getByText("Se repite")).toBeVisible();
  await owner.getByRole("link", { name: "Gestionar" }).first().click();
  await expect(owner.getByText(/Cada 15 días · hasta el/)).toBeVisible();
  await admin.goto(businessUrl);
  await admin.getByRole("button", { name: "Procesar pendientes ahora" }).click();
  await expect(admin.getByText("Pendientes procesados")).toBeVisible();
  if (process.env.E2E_SHOTS) await admin.screenshot({ path: `${process.env.E2E_SHOTS}/whatsapp-admin.png`, fullPage: true });
  await owner.reload();
  await expect(owner.getByText("Modo simulado: estos mensajes no le llegan al cliente.")).toBeVisible();
  await expect(owner.getByText("Enviado", { exact: true })).toBeVisible();
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/recurrente-ficha.png` });
  await owner.getByRole("button", { name: /Cancelar esta y las siguientes/ }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Cancelar las citas" }).click();
  await expect(owner.getByText("Citas canceladas")).toBeVisible();
});
