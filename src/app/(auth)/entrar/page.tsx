import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getStaffActor } from "@/server/web/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: PageProps<"/entrar">) {
  if (await getStaffActor()) redirect("/panel");
  const { next } = await searchParams;
  return (
    <>
      <h1 className="type-display text-3xl">Acceso para negocios</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">Propietarios, administradores y empleados.</p>
      <LoginForm next={typeof next === "string" ? next : undefined} />
      <p className="mt-6 border-t border-divider pt-3 text-center text-sm text-muted-foreground">
        ¿Eres cliente? <Link href="/mis-tarjetas" className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4">Ver mis tarjetas</Link>
      </p>
      <Button asChild variant="ghost" className="mt-2 w-full">
        <Link href="/">
          <ArrowLeft className="size-4" /> Volver al inicio
        </Link>
      </Button>
    </>
  );
}
