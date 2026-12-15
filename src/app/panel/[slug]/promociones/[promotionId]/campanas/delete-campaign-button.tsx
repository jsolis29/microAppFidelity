import { Trash2 } from "lucide-react";
import { ConfirmAction } from "@/components/ui/confirm";
import { t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";

const s = t.campaigns;

/** Eliminar un borrador, con confirmación (acción destructiva). */
export function DeleteCampaignButton({ action }: { action: (form: FormData) => Promise<ActionResult<unknown>> }) {
  return (
    <ConfirmAction action={action} title={s.deleteTitle} description={s.deleteDescription} confirmLabel={s.delete} successMessage={s.deleted} size="lg" danger>
      <Trash2 aria-hidden /> {s.delete}
    </ConfirmAction>
  );
}
