"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { SelectField, TextField } from "@/components/ui/form-fields";
import { Select } from "@/components/ui/input";
import { changeRoleAction, inviteStaffAction } from "../actions";

export function InviteForm({ slug, roles }: { slug: string; roles: { value: string; label: string }[] }) {
  return (
    <ActionForm action={inviteStaffAction.bind(null, slug)} successMessage="Invitación enviada" resetOnSuccess className="sm:grid-cols-[1fr_200px_auto] sm:items-end">
      <TextField label="Correo electrónico" name="email" type="email" required />
      <SelectField label="Rol" name="role" defaultValue="EMPLOYEE" options={roles} />
      <SubmitButton pendingText="Enviando…">Enviar invitación</SubmitButton>
    </ActionForm>
  );
}

export function RoleSelect({ slug, membershipId, role, roles }: { slug: string; membershipId: string; role: string; roles: { value: string; label: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      aria-label="Rol"
      defaultValue={role}
      disabled={pending}
      className="h-8 w-40"
      onChange={(e) => {
        const form = new FormData();
        form.set("role", e.target.value);
        start(async () => {
          const r = await changeRoleAction(slug, membershipId, form);
          if (r.ok) {
            toast.success("Rol actualizado");
            router.refresh();
          } else toast.error(r.error.message);
        });
      }}
    >
      {roles.map((r) => (
        <option key={r.value} value={r.value}>{r.label}</option>
      ))}
    </Select>
  );
}
