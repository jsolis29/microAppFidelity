"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { consumeAccessAction } from "../../../actions";

export function ConsumeAccess({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
      <Button
        size="lg"
        className="w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await consumeAccessAction(token);
            if (r.ok) router.replace(r.data);
            else setError(r.error.message);
          })
        }
      >
        {pending ? "Abriendo…" : "Ver mis tarjetas"}
      </Button>
    </>
  );
}
