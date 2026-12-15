"use client";

import { Check, Copy, ExternalLink, MessageCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

const l = t.bookingLink;

/** Copiar, abrir o compartir el enlace para agendar. WhatsApp se abre sin destinatario: lo elige el personal. */
export function BookingLinkButtons({ url, businessName }: { url: string; businessName: string }) {
  const [copied, setCopied] = useState(false);
  const text = l.shareText.replace("{negocio}", () => businessName).replace("{url}", () => url);
  return (
    <div className="grid gap-3">
      <p className="break-all rounded-md bg-muted px-3 py-2 text-sm" data-testid="booking-link">{url}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle /> {l.share}
          </a>
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? l.copied : l.copy}
        </Button>
        <Button asChild variant="outline">
          <a href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink /> {l.open}
          </a>
        </Button>
      </div>
    </div>
  );
}
