"use client";

import { useEffect, useRef, useState } from "react";
import { BookingForm } from "@/app/panel/[slug]/agenda/booking-form";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { textOn } from "@/lib/color";
import { createPublicBookingAction, findPublicSlotsAction, type BookedAppointment } from "./actions";

const p = t.publicBooking;

export function PublicBooking({
  token,
  accent,
  services,
  professionals,
  timezone,
  minDate,
  maxDate,
}: {
  token: string;
  accent: string;
  services: { id: string; label: string }[];
  professionals: { id: string; name: string }[];
  timezone: string;
  minDate: string;
  maxDate: string;
}) {
  const [done, setDone] = useState<BookedAppointment | null>(null);
  const [findSlots] = useState(() => findPublicSlotsAction.bind(null, token));
  const [action] = useState(() => createPublicBookingAction.bind(null, token));
  const doneRef = useRef<HTMLDivElement>(null);
  // El formulario es largo y la confirmación corta: sin esto, en el sitio web el aviso queda fuera de la pantalla.
  // Se lleva a la vista y recibe el foco (lectores de pantalla y teclado siguen desde ahí).
  useEffect(() => {
    const el = doneRef.current;
    if (!done || !el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
  }, [done]);
  if (done) {
    const when = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone }).format(new Date(done.startsAt));
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className="grid scroll-mt-24 gap-3 outline-none">
        <h2 className="type-title text-xl">{p.doneTitle}</h2>
        <div>
          <p className="font-semibold first-letter:uppercase">{when}</p>
          <p className="text-muted-foreground">
            {done.serviceName} · {done.professionalName}
          </p>
        </div>
        <p className="text-sm">{p.donePending}</p>
        <div>
          <Button type="button" variant="outline" onClick={() => setDone(null)}>
            {p.another}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <BookingForm<BookedAppointment>
      mode="public"
      action={action}
      findSlots={findSlots}
      services={services}
      professionals={professionals}
      timezone={timezone}
      minDate={minDate}
      maxDate={maxDate}
      initial={{ serviceId: services.length === 1 ? services[0]!.id : undefined, date: minDate }}
      onSaved={setDone}
      submitStyle={{ background: accent, color: textOn(accent) }}
    />
  );
}
