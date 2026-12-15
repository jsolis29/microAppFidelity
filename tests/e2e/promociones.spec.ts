import { expect, test, type Page } from "@playwright/test";
import { waitForLink } from "./mailbox";

/**
 * Promociones + WhatsApp (PO §2.7): registro con consentimiento → promoción → campaña → abrir WhatsApp → "Lo envié".
 * Mismo entorno que full-flow.spec.ts (dev server + BD sembrada + buzón de .data/dev-mail).
 * wa.me no se carga de verdad: la pestaña nueva se intercepta y solo se comprueba la URL del enlace.
 */
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@selloclub.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin-dev-password-1";
const run = Date.now().toString(36);
const slug = `promos-e2e-${run}`;
const businessName = `Promos E2E ${run}`;
const ownerEmail = `owner-promos-${run}@e2e.local`;
const firstName = "Valentina";
const customerName = `${firstName} ${run}`;
const customerEmail = `cliente-promos-${run}@e2e.local`;
// Celular de Costa Rica (8 dígitos que empiezan por 8), distinto en cada corrida.
const localPhone = `8${String(Date.now()).slice(-7)}`;
const PASSWORD = "clave-segura-e2e-123";

async function login(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("promociones: consentimiento → promoción → campaña → abrir WhatsApp → lo envié", async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const customer = await (await browser.newContext()).newPage();

  // wa.me (y su redirección a api.whatsapp.com) nunca se cargan de verdad.
  await ownerContext.route("https://wa.me/**", (r) => r.fulfill({ body: "ok", contentType: "text/plain" }));
  await ownerContext.route("https://api.whatsapp.com/**", (r) => r.fulfill({ body: "ok", contentType: "text/plain" }));

  // 1. Super admin crea el negocio en Costa Rica
  await login(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(admin).toHaveURL(/\/admin$/);
  await admin.goto("/admin/negocios/nuevo");
  await admin.getByLabel("Nombre comercial").fill(businessName);
  await admin.getByLabel("Identificador público (slug)").fill(slug);
  await admin.getByLabel("País").selectOption("CR");
  await admin.getByLabel("Zona horaria").selectOption("America/Costa_Rica");
  await admin.getByLabel("Moneda").selectOption("CRC");
  await admin.getByLabel("Correo del propietario").fill(ownerEmail);
  const t1 = Date.now();
  await admin.getByRole("button", { name: "Crear negocio" }).click();
  await expect(admin).toHaveURL(/\/admin\/negocios\/[0-9a-f-]{36}$/);

  // 2. El propietario acepta la invitación y crea un programa activo
  await owner.goto(await waitForLink(ownerEmail, t1));
  await owner.getByLabel("Tu nombre").fill("Paula Propietaria");
  await owner.getByLabel("Crea una contraseña").fill(PASSWORD);
  await owner.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(owner).toHaveURL(new RegExp(`/panel/${slug}$`));

  await owner.goto(`/panel/${slug}/programas/nuevo`);
  await owner.getByLabel("Nombre del programa").fill("Café gratis");
  await owner.getByLabel("Sellos requeridos").fill("5");
  await owner.getByLabel("Recompensa", { exact: true }).fill("1 café gratis");
  await owner.getByLabel("Estado", { exact: true }).selectOption("ACTIVE");
  await owner.getByRole("button", { name: "Crear programa" }).click();
  await expect(owner).toHaveURL(/\/programas\/[0-9a-f-]{36}$/);

  // 3. El cliente se registra con celular de CR y acepta WhatsApp (sesión propia: el consentimiento se registra)
  await customer.goto(`/n/${slug}`);
  await customer.getByRole("link", { name: "Obtener mi tarjeta" }).click();
  await customer.getByLabel("Tu nombre").fill(customerName);
  await customer.getByLabel("Correo electrónico").fill(customerEmail);
  await customer.getByLabel("Teléfono (opcional)").fill(`${localPhone.slice(0, 4)}-${localPhone.slice(4)}`);
  await customer.getByLabel(/Acepto los/).check();
  await customer.getByLabel(/Acepto recibir promociones/).check();
  await customer.getByRole("button", { name: "Obtener mi tarjeta" }).click();
  await expect(customer).toHaveURL(/\/mis-tarjetas\/[0-9a-f-]{36}\?nueva=1$/);

  await customer.goto("/mis-tarjetas");
  const consents = customer.getByRole("region", { name: "Promociones por WhatsApp" });
  await expect(consents.getByText(`Recibes promociones de ${businessName} por WhatsApp`)).toBeVisible();
  await expect(consents.getByText(`+506 ${localPhone.slice(0, 4)} ${localPhone.slice(4)}`)).toBeVisible();
  await expect(consents.getByRole("button", { name: "Dejar de recibir" })).toBeVisible();

  // 4. Promoción porcentual desde las tarjetas de tipo, y activarla
  await owner.goto(`/panel/${slug}/promociones`);
  await owner.getByRole("link", { name: "Nueva promoción" }).first().click();
  await owner.getByRole("link", { name: /Porcentual/ }).click();
  await expect(owner).toHaveURL(/\/promociones\/nueva\?tipo=PERCENT$/);
  await owner.getByLabel("Nombre", { exact: true }).fill("Diciembre feliz");
  await owner.getByLabel("Porcentaje de descuento").fill("15");
  await owner.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(owner).toHaveURL(/\/promociones\/[0-9a-f-]{36}$/);
  const promotionUrl = owner.url();

  await owner.getByRole("button", { name: "Activar", exact: true }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Activar", exact: true }).click();
  await expect(owner.getByText("Promoción activada")).toBeVisible();
  await expect(owner.getByRole("link", { name: "Nueva campaña" })).toBeVisible();

  // 5. Segmentos: el cliente cuenta como contactable
  await owner.goto(`/panel/${slug}/promociones/segmentos`);
  await owner.getByLabel("Segmento", { exact: true }).selectOption("ALL");
  await owner.getByRole("button", { name: "Calcular" }).click();
  await expect(owner.getByRole("heading", { name: "Segmento: 1 · Contactables: 1" })).toBeVisible();

  // 6. Campaña: segmento Todos, mensaje con variables, vista previa con el cliente real y pie de baja
  await owner.goto(promotionUrl);
  await owner.getByRole("link", { name: "Nueva campaña" }).click();
  await expect(owner).toHaveURL(/\/campanas\/nueva$/);
  await owner.getByLabel("Segmento", { exact: true }).selectOption("ALL");
  await owner.getByLabel("Mensaje", { exact: true }).fill("Hola {nombre_cliente}, esta semana tienes {beneficio}. ¡Te esperamos!");
  await expect(owner.getByText(`Así lo vería ${firstName}`)).toBeVisible();
  const bubble = owner.getByText(new RegExp(`^Hola ${firstName}, esta semana tienes 15 % de descuento`));
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText(`Responde BAJA si no quieres recibir más promociones de ${businessName}.`);

  await owner.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(owner).toHaveURL(/\/campanas\/[0-9a-f-]{36}$/);
  await owner.getByRole("button", { name: /^Preparar envío/ }).click();
  const prepareDialog = owner.getByRole("alertdialog");
  await expect(prepareDialog.getByRole("heading", { name: "¿Preparar el envío a 1 cliente?" })).toBeVisible();
  await expect(prepareDialog.getByText("Segmento: 1 · Contactables: 1")).toBeVisible();
  await prepareDialog.getByRole("button", { name: "Preparar envío" }).click();
  await expect(owner).toHaveURL(/\/campanas\/[0-9a-f-]{36}\/envio$/);

  // 7. Envío: antes de abrir no se puede marcar como enviado (CA-PRO-06)
  const row = owner.getByRole("listitem").filter({ has: owner.getByRole("link", { name: `Ficha de ${firstName}` }) });
  await expect(row.getByText("Pendiente")).toBeVisible();
  await expect(row.getByRole("button", { name: "Lo envié" })).toHaveCount(0);

  const popupPromise = owner.waitForEvent("popup");
  await row.getByRole("button", { name: "Abrir WhatsApp" }).click();
  // PRO-RN-29: entre las 20:00 y las 8:00 del negocio aparece un aviso que se puede ignorar.
  const night = owner.getByRole("alertdialog", { name: "Es tarde para escribir" });
  const popupOrNight = await Promise.race([popupPromise.then(() => "popup" as const), night.waitFor().then(() => "night" as const)]);
  if (popupOrNight === "night") await night.getByRole("button", { name: "Abrir de todos modos" }).click();
  const popup = await popupPromise;
  await popup.waitForURL(/^https:\/\/wa\.me\//);
  const wa = new URL(popup.url());
  expect(wa.origin + wa.pathname).toBe(`https://wa.me/506${localPhone}`);
  const text = wa.searchParams.get("text") ?? "";
  expect(wa.search).toMatch(new RegExp(`^\\?text=Hola(%20|\\+)${firstName}%2C`));
  expect(text).toContain(`Hola ${firstName}, esta semana tienes 15 % de descuento`);
  expect(text).toContain("Responde BAJA");
  await popup.close();

  // 8. "Lo envié" → marcado como enviado y métrica confirmada
  await expect(row.getByText("WhatsApp abierto")).toBeVisible();
  await row.getByRole("button", { name: "Lo envié" }).click();
  await expect(row.getByText("Marcado como enviado")).toBeVisible();
  await expect(owner.getByText("1 de 1 marcados como enviados")).toBeVisible();
  const markedStat = owner.getByText("Marcados como enviados (confirmado por ti)").locator("xpath=../..");
  await expect(markedStat).toHaveText(/^Marcados como enviados \(confirmado por ti\)\s*1$/);
});
