import type { ComponentProps } from "react";
import { describe, expectTypeOf, it } from "vitest";
import type { ActionForm } from "@/components/ui/action-form";

// React avisa "Cannot specify a encType or method for a form that specifies a function
// as the action" si se pasan. ActionForm siempre usa una función, así que el tipo los
// excluye; `npm run typecheck` falla si alguien vuelve a permitirlos.
describe("ActionForm", () => {
  it("no acepta encType ni method", () => {
    type Props = ComponentProps<typeof ActionForm>;
    expectTypeOf<Props>().not.toHaveProperty("encType");
    expectTypeOf<Props>().not.toHaveProperty("method");
  });
});
