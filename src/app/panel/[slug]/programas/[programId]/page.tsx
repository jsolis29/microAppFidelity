import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm";
import { PageHeader } from "@/components/ui/misc";
import { t } from "@/i18n";
import { can } from "@/server/auth/rbac";
import { AppError } from "@/server/lib/errors";
import { getProgram } from "@/server/modules/programs/service";
import { publicFileUrl } from "@/server/storage";
import { requireBusiness } from "@/server/web/session";
import { archiveProgramAction, updateProgramAction, uploadProgramImageAction } from "../../actions";
import { ImageUpload } from "../../configuracion/image-upload";
import { ProgramForm } from "../program-form";

export const metadata = { title: "Programa" };
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export default async function ProgramPage({ params }: PageProps<"/panel/[slug]/programas/[programId]">) {
  const { slug, programId } = await params;
  const b = await requireBusiness(slug);
  const p = await getProgram(b.actor, b.businessId, programId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const canManage = can(b.actor, "program:manage", b.businessId);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={`${p.stampIcon} ${p.name}`}
        description={`${p._count.cards} tarjetas emitidas`}
        actions={
          <>
            <StatusBadge status={p.status} label={t.enums.programStatus[p.status]} />
            {p.status === "ACTIVE" ? (
              <Link className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4" href={`/n/${slug}/p/${p.id}`} target="_blank">Ver página pública</Link>
            ) : null}
          </>
        }
      />
      {canManage ? (
        <div className="grid gap-6">
          <Card>
            <CardContent className="pt-5">
              <ProgramForm
                action={updateProgramAction.bind(null, slug, p.id)}
                submitLabel="Guardar cambios"
                lockStamps={p._count.cards > 0}
                defaults={{ ...p, startsAt: day(p.startsAt), endsAt: day(p.endsAt) }}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Imagen del programa</CardTitle>
              <CardDescription>Se muestra en la página pública. PNG, JPG o WebP, máximo 2 MB.</CardDescription>
            </CardHeader>
            <CardContent>
              <ImageUpload action={uploadProgramImageAction.bind(null, slug, p.id)} currentUrl={publicFileUrl(p.imageKey)} label="Subir imagen" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Archivar programa</CardTitle>
              <CardDescription>Deja de mostrarse y no admite nuevos clientes. Las tarjetas y el historial se conservan.</CardDescription>
            </CardHeader>
            <CardContent>
              <ConfirmAction
                action={archiveProgramAction.bind(null, slug, p.id)}
                title="¿Archivar este programa?"
                description="Los clientes no podrán unirse ni sumar sellos. Esta acción queda registrada en la auditoría."
                confirmLabel="Archivar"
                successMessage="Programa archivado"
                danger
              >
                Archivar
              </ConfirmAction>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardContent className="grid gap-2 pt-5 text-sm">
            <p>{p.description}</p>
            <p><strong>{p.stampsRequired}</strong> sellos → {p.rewardDescription}</p>
            <p className="text-muted-foreground">{t.enums.afterRedeem[p.afterRedeem]}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
