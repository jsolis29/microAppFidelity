import { type ComponentProps, createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field, Input } from "@/components/ui/input";

type FieldProps = ComponentProps<typeof Field>;

describe("Field", () => {
  it("dos campos con el mismo name en la misma página tienen id distintos y cada label apunta al suyo", () => {
    const html = renderToString(
      createElement(
        "div",
        null,
        createElement(Field, { label: "Nombre del barbero", name: "name" } as FieldProps, createElement(Input)),
        createElement(Field, { label: "Nombre del servicio", name: "name" } as FieldProps, createElement(Input)),
      ),
    );
    const ids = [...html.matchAll(/<input[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    const fors = [...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(fors).toEqual(ids);
  });
});
