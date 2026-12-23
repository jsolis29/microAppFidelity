import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

const request = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(url, { headers: { host: new URL(url).host, ...headers } });

describe("proxy: dominio propio del sitio web", () => {
  const original = process.env.APP_URL;
  beforeEach(() => {
    process.env.APP_URL = "https://app.selloclub.com";
  });
  afterEach(() => {
    process.env.APP_URL = original;
  });

  it("reescribe la visita al sitio del dominio, con CSP", () => {
    const res = proxy(request("https://esteticapatitos.com/"));
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/sitio/esteticapatitos.com");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });

  it("usa X-Forwarded-Host cuando lo hay (Amplify / CloudFront)", () => {
    const res = proxy(request("https://interno.lambda/agendar", { "x-forwarded-host": "www.esteticapatitos.com" }));
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/sitio/esteticapatitos.com/agendar");
  });

  it("en un dominio propio /admin no redirige al inicio de sesión: queda dentro del sitio (404)", () => {
    const res = proxy(request("https://esteticapatitos.com/admin"));
    expect(res.headers.get("location")).toBeNull();
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/sitio/esteticapatitos.com/admin");
  });

  it("en un dominio propio /favicon.ico es el ícono del negocio; en la plataforma, el de SelloClub", () => {
    const res = proxy(request("https://www.esteticapatitos.com/favicon.ico"));
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/api/sites/esteticapatitos.com/icon");
    expect(proxy(request("https://app.selloclub.com/favicon.ico")).headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("el host de la plataforma sigue igual", () => {
    const res = proxy(request("https://app.selloclub.com/admin"));
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("location")).toContain("/entrar");
    expect(proxy(request("https://app.selloclub.com/n/patitos")).headers.get("x-middleware-rewrite")).toBeNull();
  });
});
