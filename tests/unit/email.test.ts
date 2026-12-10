import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Email } from "@/components/ui/email";

// Patrón con el que un proxy (Cloudflare "Email Address Obfuscation") detecta correos en el HTML.
const EMAIL_IN_HTML = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

describe("<Email>", () => {
  it("el HTML del servidor no contiene el correo completo, pero el texto sí", () => {
    const html = renderToString(createElement("p", null, createElement(Email, { value: "johan16192@hotmail.com" })));
    expect(html).not.toMatch(EMAIL_IN_HTML);
    expect(html.replace(/<!-- -->/g, "")).toBe("<p>johan16192@hotmail.com</p>");
  });

  it("deja igual un texto sin arroba", () => {
    expect(renderToString(createElement(Email, { value: "sin correo" }))).toBe("sin correo");
  });
});

describe("las páginas muestran correos con <Email>", () => {
  // Evita volver a escribir {x.email} directamente en JSX: Cloudflare lo reescribiría y React fallaría
  // al hidratar ("Hydration failed because the server rendered HTML didn't match the client").
  const root = path.resolve(import.meta.dirname, "../../src");
  const files = (function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) return p.includes("generated") ? [] : walk(p);
      return p.endsWith(".tsx") ? [p] : [];
    });
  })(root);

  it("ningún {…email} suelto en el texto de un componente", () => {
    const offenders = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => ({ line, n: i + 1 }))
        // `{algo.email}` como hijo de JSX (no como valor de un atributo `prop={…}`).
        .filter(({ line }) => /(^|[^=])\{[\w.?!]*\.email\}/.test(line) || /\$\{[\w.?!]*\.email\}/.test(line))
        .map(({ n }) => `${path.relative(root, f)}:${n}`),
    );
    expect(offenders).toEqual([]);
  });
});
