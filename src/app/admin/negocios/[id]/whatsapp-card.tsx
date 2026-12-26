import { WhatsappMessages } from "@/components/whatsapp/messages";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-fields";
import { formatDateTime, t } from "@/i18n";
import { REMINDER_HOURS } from "@/server/modules/whatsapp/domain";
import { getWhatsappForAdmin } from "@/server/modules/whatsapp/service";
import { requireSuperAdmin } from "@/server/web/session";
import {
  checkWhatsappAction,
  processWhatsappAction,
  saveWhatsappCredentialsAction,
  saveWhatsappSettingsAction,
  sendWhatsappTestAction,
  syncWhatsappTemplatesAction,
} from "../../actions";

const w = t.whatsapp;

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-divider pt-6">
      <div>
        <h3 className="type-title text-lg">{title}</h3>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function TemplateStatus({ label, status }: { label: string; status: string | null }) {
  const text = w.templateStatus[(status ?? "NONE") as keyof typeof w.templateStatus] ?? status;
  return (
    <li className="flex flex-wrap items-center gap-2">
      {label} <Badge tone={status === "APPROVED" ? "success" : status === "REJECTED" || status === "DISABLED" ? "danger" : "neutral"}>{text}</Badge>
    </li>
  );
}

/** WhatsApp del negocio: modo, credenciales de Meta, webhook, plantillas, prueba e historial. Solo super admin. */
export async function WhatsappCard({ businessId, timezone }: { businessId: string; timezone: string }) {
  const actor = await requireSuperAdmin();
  const wa = await getWhatsappForAdmin(actor, businessId);
  const connected = wa.hasAccessToken && wa.hasAppSecret;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {w.adminTitle} <Badge tone={wa.mode === "META" ? "success" : wa.mode === "SIMULATED" ? "info" : "neutral"}>{w.modes[wa.mode]}</Badge>
        </CardTitle>
        <CardDescription>{w.adminDescription}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8">
        {wa.lastError ? <Alert tone="warning">{wa.lastError}</Alert> : null}
        <ActionForm action={saveWhatsappSettingsAction.bind(null, businessId)} successMessage={w.saved}>
          <SelectField label={w.mode} name="mode" defaultValue={wa.mode} hint={w.modeHint} options={(["OFF", "SIMULATED", "META"] as const).map((m) => ({ value: m, label: w.modes[m] }))} />
          <CheckboxField name="confirmationEnabled" label={w.confirmationEnabled} hint={w.confirmationHint} defaultChecked={wa.confirmationEnabled} />
          <CheckboxField name="reminderEnabled" label={w.reminderEnabled} hint={w.reminderHint} defaultChecked={wa.reminderEnabled} />
          <SelectField label={w.reminderHours} name="reminderHours" defaultValue={String(wa.reminderHours)} options={REMINDER_HOURS.map((n) => ({ value: String(n), label: w.hoursBefore.replace("{n}", String(n)) }))} />
          <div>
            <SubmitButton>{w.saveSettings}</SubmitButton>
          </div>
        </ActionForm>

        <Section title={w.metaTitle} hint={w.metaDescription}>
          {wa.encryptionReady ? (
            <ActionForm action={saveWhatsappCredentialsAction.bind(null, businessId)} successMessage={w.metaSaved} autoComplete="off">
              <TextField label={w.phoneNumberId} name="phoneNumberId" defaultValue={wa.phoneNumberId ?? ""} inputMode="numeric" required />
              <TextField label={w.wabaId} name="wabaId" defaultValue={wa.wabaId ?? ""} inputMode="numeric" required />
              <TextField label={w.accessToken} name="accessToken" type="password" autoComplete="new-password" hint={wa.hasAccessToken ? w.stored : w.accessTokenHint} required={!wa.hasAccessToken} />
              <TextField label={w.appSecret} name="appSecret" type="password" autoComplete="new-password" hint={wa.hasAppSecret ? w.stored : w.appSecretHint} required={!wa.hasAppSecret} />
              <div>
                <SubmitButton>{w.saveMeta}</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <Alert tone="warning">{w.noKey}</Alert>
          )}
        </Section>

        {connected ? (
          <>
            {wa.webhook ? (
              <Section title={w.webhookTitle} hint={w.webhookHelp}>
                <dl className="grid gap-3 text-sm">
                  <div><dt className="text-muted-foreground">{w.webhookUrl}</dt><dd className="select-all break-all font-mono">{wa.webhook.url}</dd></div>
                  <div><dt className="text-muted-foreground">{w.verifyToken}</dt><dd className="select-all break-all font-mono">{wa.webhook.verifyToken}</dd></div>
                </dl>
              </Section>
            ) : null}
            <Section title={w.connection}>
              {wa.lastCheckedAt ? (
                <p className="text-sm">
                  {w.connectedAs}: <strong className="tabular-nums">{wa.displayPhone ?? wa.phoneNumberId}</strong>
                  {wa.verifiedName ? ` · ${wa.verifiedName}` : ""}
                  <span className="block text-muted-foreground">{w.lastChecked}: {formatDateTime(wa.lastCheckedAt, timezone)}</span>
                </p>
              ) : null}
              <ActionForm action={checkWhatsappAction.bind(null, businessId)} successMessage={w.checked}>
                <div><SubmitButton variant="outline">{w.check}</SubmitButton></div>
              </ActionForm>
            </Section>
            <Section title={w.templatesTitle} hint={w.templatesHelp}>
              <ul className="grid gap-2 text-sm">
                <TemplateStatus label={w.kind.CONFIRMATION} status={wa.templates.CONFIRMATION} />
                <TemplateStatus label={w.kind.REMINDER} status={wa.templates.REMINDER} />
              </ul>
              <ActionForm action={syncWhatsappTemplatesAction.bind(null, businessId)} successMessage={w.templatesSynced}>
                <div><SubmitButton variant="outline">{w.syncTemplates}</SubmitButton></div>
              </ActionForm>
            </Section>
          </>
        ) : null}

        {wa.mode !== "OFF" ? (
          <Section title={w.testTitle} hint={w.testPhoneHint}>
            <ActionForm action={sendWhatsappTestAction.bind(null, businessId)} successMessage={w.testSent}>
              <TextField label={w.testPhone} name="phone" type="tel" inputMode="tel" required />
              <div><SubmitButton variant="outline">{w.sendTest}</SubmitButton></div>
            </ActionForm>
          </Section>
        ) : null}

        <Section title={w.historyTitle} hint={wa.mode !== "OFF" ? w.processHint : undefined}>
          {wa.mode !== "OFF" ? (
            <ActionForm action={processWhatsappAction.bind(null, businessId)} successMessage={w.processed}>
              <div><SubmitButton variant="outline">{w.process}</SubmitButton></div>
            </ActionForm>
          ) : null}
          <WhatsappMessages messages={wa.messages} timezone={timezone} empty={w.historyEmpty} />
        </Section>
      </CardContent>
    </Card>
  );
}
