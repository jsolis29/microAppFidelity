import type { ComponentType } from "react";
import type { TemplateId } from "@/server/modules/website/domain";
import { ClasicaTemplate } from "./templates/clasica";
import type { LandingProps } from "./types";

/**
 * Plantilla por id. El tipo obliga a registrar aquí cada id de TEMPLATE_IDS (src/server/modules/website/domain.ts).
 * Para un cliente a la medida: crear src/landing/custom/<id>, agregar el id a TEMPLATE_IDS y registrarlo aquí.
 */
export const TEMPLATES: Record<TemplateId, ComponentType<LandingProps>> = {
  clasica: ClasicaTemplate,
};
