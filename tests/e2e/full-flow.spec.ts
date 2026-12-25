import { expect, test, type Page } from "@playwright/test";
import { waitForLink } from "./mailbox";

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@miclubcr.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin-dev-password-1";
const run = Date.now().toString(36);
const slug = `heladeria-e2e-${run}`;
const ownerEmail = `owner-${run}@e2e.local`;
const employeeEmail = `employee-${run}@e2e.local`;
const customerEmail = `cliente-${run}@e2e.local`;
const PASSWORD = "clave-segura-e2e-123";

async function login(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

async function acceptInvite(page: Page, email: string, since: number, name: string) {
  const link = await waitForLink(email, since);
  await page.goto(link);
  await page.getByLabel("Tu nombre").fill(name);
  await page.getByLabel("Crea una contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(page).toHaveURL(new RegExp(`/panel/${slug}$`));
}

test("flujo completo: negocio → programa → cliente → sellos → canje", async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const owner = await (await browser.newContext()).newPage();
  const employee = await (await browser.newContext()).newPage();
  const customer = await (await browser.newContext()).newPage();

  // 1. Super admin crea el negocio
  await login(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.goto("/admin/negocios/nuevo");
  await admin.getByLabel("Nombre comercial").fill(`Heladería E2E ${run}`);
  await admin.getByLabel("Identificador público (slug)").fill(slug);
  await admin.getByLabel("Categoría").selectOption("ICE_CREAM");
  await admin.getByLabel("Correo del propietario").fill(ownerEmail);
  const t1 = Date.now();
  await admin.getByRole("button", { name: "Crear negocio" }).click();
  await expect(admin).toHaveURL(/\/admin\/negocios\/[0-9a-f-]{36}$/);
  await expect(admin.getByRole("heading", { name: `Heladería E2E ${run}` })).toBeVisible();

  // 2. El propietario acepta la invitación y configura el negocio y el programa
  await acceptInvite(owner, ownerEmail, t1, "Olga Propietaria");
  await owner.goto(`/panel/${slug}/configuracion`);
  await owner.getByLabel("Segundos entre sellos").fill("0");
  await owner.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(owner.getByText("Configuración guardada")).toBeVisible();

  await owner.goto(`/panel/${slug}/programas/nuevo`);
  await owner.getByLabel("Nombre del programa").fill("Helado gratis");
  await owner.getByLabel("Sellos requeridos").fill("2");
  await owner.getByLabel("Recompensa", { exact: true }).fill("1 helado sencillo");
  await owner.getByLabel("Estado", { exact: true }).selectOption("ACTIVE");
  await owner.getByRole("button", { name: "Crear programa" }).click();
  await expect(owner).toHaveURL(/\/programas\/[0-9a-f-]{36}$/);

  // El propietario invita a un empleado
  await owner.goto(`/panel/${slug}/equipo`);
  await owner.getByLabel("Correo electrónico").fill(employeeEmail);
  const t2 = Date.now();
  await owner.getByRole("button", { name: "Enviar invitación" }).click();
  await expect(owner.getByText("Invitación enviada")).toBeVisible();
  await acceptInvite(employee, employeeEmail, t2, "Esteban Empleado");

  // 3. El cliente obtiene su tarjeta sin contraseña
  await customer.goto(`/n/${slug}`);
  await customer.getByRole("link", { name: "Obtener mi tarjeta" }).click();
  await customer.getByLabel("Tu nombre").fill("Camila");
  await customer.getByLabel("Correo electrónico").fill(customerEmail);
  await customer.getByLabel(/Acepto los/).check();
  await customer.getByRole("button", { name: "Obtener mi tarjeta" }).click();
  await expect(customer).toHaveURL(/\/mis-tarjetas\/[0-9a-f-]{36}\?nueva=1$/);
  await expect(customer.getByText("Tu tarjeta está activa")).toBeVisible();
  const code = (await customer.getByTestId("card-code").innerText()).replace(/\s/g, "");
  expect(code).toMatch(/^[0-9A-Z]{20}$/);

  // El área del cliente no lleva el logo de la plataforma; vuelve a Mis tarjetas y de ahí al inicio.
  const cardUrl = customer.url();
  await expect(customer.getByRole("link", { name: /MiClubCR/ })).toHaveCount(0);
  await customer.getByRole("link", { name: "Mis tarjetas", exact: true }).click();
  await expect(customer).toHaveURL(/\/mis-tarjetas$/);
  await expect(customer.getByRole("link", { name: /MiClubCR/ })).toHaveCount(0);
  await customer.getByRole("link", { name: "Volver al inicio" }).click();
  await expect(customer).toHaveURL(/\/$/);
  await customer.goto(cardUrl);

  // 4–5. El empleado registra sellos hasta completar la tarjeta
  async function scan() {
    await employee.goto(`/panel/${slug}/escanear`);
    await employee.getByRole("button", { name: "Escribir el código" }).click();
    await employee.getByLabel("Código de la tarjeta").fill(code);
    await employee.getByRole("button", { name: "Buscar tarjeta" }).click();
    await expect(employee.getByText("Camila")).toBeVisible();
  }
  await scan();
  await employee.getByRole("button", { name: /Agregar sello/ }).click();
  await expect(employee.getByText("Sello agregado")).toBeVisible();
  await scan();
  await employee.getByRole("button", { name: /Agregar sello/ }).click();
  await expect(employee.getByText("¡Tarjeta completa!")).toBeVisible();

  await customer.reload();
  await expect(customer.getByText("Recompensa disponible:")).toBeVisible();

  // 6. Canje de la recompensa
  await scan();
  await employee.getByRole("button", { name: "Canjear recompensa" }).click();
  await employee.getByRole("button", { name: "Sí, canjear" }).click();
  await expect(employee.getByText("Recompensa canjeada")).toBeVisible();

  // 7. La tarjeta del cliente se actualiza (ciclo reiniciado + historial)
  await customer.reload();
  await expect(customer.getByRole("img", { name: /0 de 2 sellos/ })).toBeVisible();
  await expect(customer.getByText("Canjeaste: 1 helado sencillo")).toBeVisible();

  // Aislamiento: el empleado no accede al panel de otro negocio
  const other = await employee.goto("/panel/cafeteria-central");
  expect(other?.status()).toBe(404);
});
