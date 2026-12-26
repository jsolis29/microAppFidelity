import { Badge } from "@/components/ui/badge";
import type { WhatsappMessageKind, WhatsappMessageStatus } from "@/generated/prisma/enums";
import { formatDateTime, t } from "@/i18n";
import { whatsappReason } from "@/server/modules/whatsapp/service";

const w = t.whatsapp;
const TONE = { QUEUED: "neutral", SENDING: "neutral", SENT: "info", DELIVERED: "success", READ: "success", FAILED: "danger", SKIPPED: "warning" } as const;

interface Row {
  id: string;
  kind: WhatsappMessageKind;
  status: WhatsappMessageStatus;
  simulated: boolean;
  reason: string | null;
  providerErrorCode: number | null;
  createdAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
}

/** Historial de mensajes automáticos con su estado de entrega. Los simulados siempre se distinguen. */
export function WhatsappMessages({ messages, timezone, empty }: { messages: Row[]; timezone: string; empty: string }) {
  if (!messages.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-divider text-sm">
      {messages.map((m) => (
        <li key={m.id} className="grid gap-1 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{w.kind[m.kind]}</span>
            <Badge tone={TONE[m.status]}>{w.status[m.status]}</Badge>
            {m.simulated ? <Badge>{w.simulated}</Badge> : null}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatDateTime(m.readAt ?? m.deliveredAt ?? m.sentAt ?? m.createdAt, timezone)}</span>
          </div>
          {m.reason ? (
            <p className="text-muted-foreground">
              {whatsappReason(m.reason)}
              {m.providerErrorCode !== null ? ` (Meta ${m.providerErrorCode})` : ""}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
