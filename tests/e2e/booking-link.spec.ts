import { expect, test, type Page } from "@playwright/test";
import { waitForLink } from "./mailbox";

/**
 * Enlace para agendar: el negocio lo crea → un cliente sin cuenta agenda → la cita llega a la agenda por confirmar →
 * al cambiar el enlace, el anterior deja de existir. El enlace de un salón solo muestra ese salón.
 * Mismo entorno que barbershop.spec.ts (dev server + BD sembrada + buzón de .data/dev-mail).
 */
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@selloclub.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin-dev-password-1";
const run = Date.now().toString(36);
const slug = `salon-e2e-${run}`;
const ownerEmail = `owner-salon-${run}@e2e.local`;
const localPhone = `8${String(Date.now()).slice(-7)}`;
const PASSWORD = "clave-segura-e2e-123";
const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

async function login(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("enlace para agendar: crear → reservar sin cuenta → agenda → cambiar enlace", async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const owner = await (await browser.newContext()).newPage();
  const visitor = await (await browser.newContext()).newPage();

  await login(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.goto("/admin/negocios/nuevo");
  await admin.getByLabel("Nombre comercial").fill(`Salón E2E ${run}`);
  await admin.getByLabel("Identificador público (slug)").fill(slug);
  await admin.getByLabel("Categoría").selectOption("BEAUTY_SALON");
  await admin.getByLabel("País").selectOption("CR");
  await admin.getByLabel("Zona horaria").selectOption("America/Costa_Rica");
  await admin.getByLabel("Moneda").selectOption("CRC");
  await admin.getByLabel("Correo del propietario").fill(ownerEmail);
  const t1 = Date.now();
  await admin.getByRole("button", { name: "Crear negocio" }).click();
  await expect(admin).toHaveURL(/\/admin\/negocios\/[0-9a-f-]{36}$/);

  await owner.goto(await waitForLink(ownerEmail, t1));
  await owner.getByLabel("Tu nombre").fill("Sofía Propietaria");
  await owner.getByLabel("Crea una contraseña").fill(PASSWORD);
  await owner.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(owner).toHaveURL(new RegExp(`/panel/${slug}$`));

  // Salón de belleza: el módulo está activo sin intervención del super admin, con textos neutros.
  await owner.goto(`/panel/${slug}/barberia`);
  await expect(owner.getByRole("heading", { name: "Servicios y horarios" })).toBeVisible();
  const newProfessional = owner.locator("details", { hasText: "Nuevo profesional" });
  await newProfessional.locator('input[name="name"]').fill("Sara");
  await newProfessional.getByRole("button", { name: "Agregar" }).click();
  await expect(owner.getByRole("link", { name: "Horario", exact: true })).toBeVisible();
  await owner.goto(`/panel/${slug}/barberia`);
  const newService = owner.locator("details", { hasText: "Nuevo servicio" });
  if ((await newService.getAttribute("open")) === null) await newService.locator("summary").click();
  await newService.locator('input[name="name"]').fill("Manicure");
  await newService.locator('input[name="durationMinutes"]').fill("30");
  await newService.locator('input[name="price"]').fill("8000");
  await newService.getByRole("button", { name: "Agregar" }).click();
  await expect(owner.getByText(/30 min ·/)).toBeVisible();
  await owner.getByRole("link", { name: "Horario", exact: true }).click();
  await expect(owner).toHaveURL(/\/barberia\/[0-9a-f-]{36}$/);
  for (const day of WEEKDAYS) {
    await owner.getByRole("listitem").filter({ hasText: day }).getByRole("button", { name: "Agregar turno" }).click();
    await owner.getByLabel(`${day} Desde`, { exact: true }).fill("08:00");
    await owner.getByLabel(`${day} Hasta`, { exact: true }).fill("18:00");
  }
  await owner.getByRole("button", { name: "Guardar horario" }).click();
  await expect(owner.getByText("Horario guardado")).toBeVisible();

  // Crear el enlace
  await owner.goto(`/panel/${slug}/barberia`);
  await owner.getByRole("button", { name: "Crear enlace" }).click();
  const shown = owner.getByTestId("booking-link");
  await expect(shown).toHaveText(/\/agendar\/[\w-]{32}$/);
  const path = new URL(await shown.innerText()).pathname;
  await expect(owner.getByRole("link", { name: "Enviar por WhatsApp" })).toHaveAttribute("href", new RegExp(`^https://wa\\.me/\\?text=.*${path.split("/").at(-1)}$`));

  // La página pública del negocio no anuncia el enlace
  await visitor.goto(`/n/${slug}`);
  await expect(visitor.getByText(`Salón E2E ${run}`)).toBeVisible();
  expect(await visitor.content()).not.toContain("/agendar");

  // El cliente agenda para mañana, sin cuenta
  await visitor.goto(path);
  await expect(visitor.getByRole("heading", { name: `Salón E2E ${run}` })).toBeVisible();
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica" }).format(new Date(Date.now() + 86_400_000));
  // En el celular el servicio es una lista desplegable (con un solo servicio ya viene elegido) y la fecha cabe en el formulario.
  await expect(visitor.getByRole("combobox", { name: "Servicio" })).toHaveValue(/[0-9a-f-]{36}/);
  await expect(visitor.getByRole("combobox", { name: "Servicio" })).toContainText("Manicure");
  const width = visitor.viewportSize()!.width;
  const dateBox = (await visitor.getByLabel("Fecha").boundingBox())!;
  expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(width);
  await visitor.getByLabel("Fecha").fill(tomorrow);
  await visitor.getByRole("button", { name: "10:00", exact: true }).click();
  await visitor.getByLabel("Tu nombre").fill("Valeria");
  await visitor.getByLabel(/Acepto los/).check();
  // Un teléfono inválido muestra el error y NO borra lo escrito (React 19 vaciaba el formulario al terminar la acción).
  await visitor.getByLabel("Teléfono").fill("123");
  await visitor.getByRole("button", { name: "Agendar cita" }).click();
  await expect(visitor.getByRole("alert").first()).toBeVisible();
  // React vaciaba el formulario un momento DESPUÉS de mostrar el error: se espera a que termine antes de mirar.
  await visitor.waitForTimeout(1500);
  await expect(visitor.getByLabel("Tu nombre")).toHaveValue("Valeria");
  await expect(visitor.getByLabel("Teléfono")).toHaveValue("123");
  await expect(visitor.getByLabel(/Acepto los/)).toBeChecked();
  await visitor.getByLabel("Teléfono").fill(localPhone);
  await visitor.getByRole("button", { name: "Agendar cita" }).click();
  await expect(visitor.getByRole("heading", { name: "Recibimos tu cita" })).toBeVisible();
  // El formulario es largo: la confirmación se lleva a la pantalla y recibe el foco.
  await expect(visitor.getByRole("heading", { name: "Recibimos tu cita" })).toBeInViewport();
  await expect(visitor.getByRole("status").filter({ hasText: "Recibimos tu cita" })).toBeFocused();
  await expect(visitor.getByText("Manicure · Sara")).toBeVisible();

  // Llega a la agenda, por confirmar y marcada "En línea"
  await owner.goto(`/panel/${slug}/agenda?vista=dia&fecha=${tomorrow}`);
  const row = owner.getByRole("listitem").filter({ hasText: "Valeria" }).last();
  await expect(row.getByText("En línea")).toBeVisible();
  await expect(row.getByRole("button", { name: "Confirmar", exact: true })).toBeVisible();

  // Cambiar el enlace invalida el anterior
  await owner.goto(`/panel/${slug}/barberia`);
  await owner.getByRole("button", { name: "Cambiar enlace" }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Cambiar enlace" }).click();
  await expect(owner.getByText("Enlace cambiado")).toBeVisible();
  await expect(shown).not.toContainText(path);
  expect((await visitor.goto(path))?.status()).toBe(404);
});
