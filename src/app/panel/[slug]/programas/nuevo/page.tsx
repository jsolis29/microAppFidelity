import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { can } from "@/server/auth/rbac";
import { requireBusiness } from "@/server/web/session";
import { createProgramAction } from "../../actions";
import { ProgramForm } from "../program-form";

export const metadata = { title: "Nuevo programa" };

export default async function NewProgramPage({ params }: PageProps<"/panel/[slug]/programas/nuevo">) {
  const { slug } = await params;
  const b = await requireBusiness(slug);
  if (!can(b.actor, "program:manage", b.businessId)) redirect(`/panel/${slug}/programas`);
  return (
    <div className="max-w-3xl">
      <PageHeader title="Nuevo programa" />
      <Card>
        <CardContent className="pt-5">
          <ProgramForm
            action={createProgramAction.bind(null, slug)}
            submitLabel="Crear programa"
            redirectTo={(id: string) => `/panel/${slug}/programas/${id}`}
          />
        </CardContent>
      </Card>
    </div>
  );
}
