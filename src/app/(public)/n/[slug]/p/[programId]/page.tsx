import { notFound } from "next/navigation";
import { StampCard } from "@/components/cards/stamp-card";
import { Alert } from "@/components/ui/misc";
import { STAMP_DENIAL_MESSAGE } from "@/server/modules/loyalty/domain";
import { getPublicBusinessBySlug } from "@/server/modules/businesses/service";
import { getPublicProgram } from "@/server/modules/programs/service";
import { publicFileUrl } from "@/server/storage";
import { JoinForm } from "./join-form";

export async function generateMetadata({ params }: PageProps<"/n/[slug]/p/[programId]">) {
  const { slug, programId } = await params;
  const p = await getPublicProgram(slug, programId);
  return { title: p?.name ?? "Programa" };
}

export default async function ProgramJoinPage({ params }: PageProps<"/n/[slug]/p/[programId]">) {
  const { slug, programId } = await params;
  const [business, program] = await Promise.all([getPublicBusinessBySlug(slug), getPublicProgram(slug, programId)]);
  if (!business || !program) notFound();

  return (
    <main className="mx-auto min-h-dvh max-w-md px-4 py-8">
      <StampCard
        businessName={business.name}
        programName={program.name}
        logoUrl={publicFileUrl(business.logoKey)}
        primaryColor={business.primaryColor}
        secondaryColor={business.secondaryColor}
        stampIcon={program.stampIcon}
        stampCount={0}
        stampsRequired={program.stampsRequired}
        rewardDescription={program.rewardDescription}
      />
      <div className="mt-6">
        <h1 className="type-display text-[2.125rem]">{program.name}</h1>
        <p className="mt-2 text-muted-foreground">
          {program.description ?? `Junta ${program.stampsRequired} sellos y recibe: ${program.rewardDescription}.`}
        </p>
      </div>
      <div className="mt-6 rounded-lg border border-border bg-surface p-5">
        {program.joinable ? (
          <JoinForm slug={slug} programId={program.id} businessName={business.name} terms={program.terms} accent={business.primaryColor} />
        ) : (
          <Alert tone="warning">{STAMP_DENIAL_MESSAGE[program.unavailableReason!]}</Alert>
        )}
      </div>
    </main>
  );
}
