import type { ComponentType } from "react";
import type { TemplateId } from "@/server/modules/website/domain";
import { SiriusTemplate } from "./custom/sirius";
import { BarberiaTemplate } from "./templates/barberia";
import { ClasicaTemplate } from "./templates/clasica";
import { RestauranteTemplate } from "./templates/restaurante";
import { SpaTemplate } from "./templates/spa";
import type { LandingProps } from "./types";

/**
 * Plantilla por id. El tipo obliga a registrar aquí cada id de TEMPLATE_IDS (src/server/modules/website/domain.ts).
 * Para un cliente a la medida: crear src/landing/custom/<id>, agregar el id a TEMPLATE_IDS y registrarlo aquí.
 */
export const TEMPLATES: Record<TemplateId, ComponentType<LandingProps>> = {
  clasica: ClasicaTemplate,
  barberia: BarberiaTemplate,
  spa: SpaTemplate,
  restaurante: RestauranteTemplate,
  // A la medida
  sirius: SiriusTemplate,
};
