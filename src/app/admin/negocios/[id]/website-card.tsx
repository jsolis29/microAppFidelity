import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckboxField, SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { servicesToText, TEMPLATE_IDS } from "@/server/modules/website/domain";
import { getWebsiteForAdmin, websiteDomainUrl } from "@/server/modules/website/service";
import { requireSuperAdmin } from "@/server/web/session";
import { setWebsiteSettingsAction, updateWebsiteContentAction } from "../../actions";

const w = t.website;
const linkClass = "inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4";

/** Sitio web del negocio: activarlo, su dominio, su plantilla y su contenido. Solo super admin. */
export async function WebsiteCard({ businessId }: { businessId: string }) {
  const actor = await requireSuperAdmin();
  const site = await getWebsiteForAdmin(actor, businessId);
  const c = site.content;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{w.adminTitle}</CardTitle>
        <CardDescription>
          {w.adminDescription} <strong>{site.enabled ? w.stateOn : w.stateOff}</strong>.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8">
        <div className="grid gap-3">
          <ActionForm action={setWebsiteSettingsAction.bind(null, businessId)} successMessage={w.saved}>
            <CheckboxField name="enabled" label={w.enabled} hint={w.enabledHint} defaultChecked={site.enabled} />
            <TextField label={w.domain} name="domain" defaultValue={site.domain ?? ""} hint={w.domainHint} inputMode="url" autoCapitalize="none" spellCheck={false} />
            <SelectField label={w.template} name="template" defaultValue={site.template} options={TEMPLATE_IDS.map((id) => ({ value: id, label: w.templates[id] }))} />
            <div>
              <SubmitButton>{w.saveSettings}</SubmitButton>
            </div>
          </ActionForm>
          <div className="flex flex-wrap gap-x-5">
            {site.enabled ? <a href={site.previewUrl} target="_blank" rel="noopener" className={linkClass}>{w.preview}</a> : null}
            {site.enabled && site.domain ? <a href={websiteDomainUrl(site.domain)} target="_blank" rel="noopener" className={linkClass}>{w.openDomain}</a> : null}
          </div>
          {site.domain ? <p className="text-xs text-muted-foreground">{w.dnsHelp}</p> : null}
        </div>

        <div className="grid gap-3 border-t border-divider pt-6">
          <div>
            <h3 className="type-title text-lg">{w.contentTitle}</h3>
            <p className="text-sm text-muted-foreground">{w.contentDescription}</p>
          </div>
          <ActionForm action={updateWebsiteContentAction.bind(null, businessId)} successMessage={w.contentSaved}>
            <TextField label={w.heroTitle} name="heroTitle" defaultValue={c.heroTitle ?? ""} hint={w.heroTitleHint} maxLength={120} />
            <TextField label={w.heroSubtitle} name="heroSubtitle" defaultValue={c.heroSubtitle ?? ""} maxLength={300} />
            <TextAreaField label={w.about} name="about" defaultValue={c.about ?? ""} hint={w.aboutHint} rows={4} maxLength={2000} />
            <TextAreaField label={w.servicesText} name="servicesText" defaultValue={servicesToText(c.services)} hint={w.servicesHint} rows={6} />
            <TextAreaField label={w.hours} name="hours" defaultValue={c.hours ?? ""} hint={w.hoursHint} rows={3} maxLength={500} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label={w.whatsapp} name="whatsapp" type="tel" inputMode="tel" defaultValue={c.whatsapp ?? ""} hint={w.whatsappHint} />
              <TextField label={w.instagram} name="instagram" defaultValue={c.instagram ?? ""} hint={w.instagramHint} autoCapitalize="none" />
              <TextField label={w.facebook} name="facebook" type="url" defaultValue={c.facebook ?? ""} hint={w.facebookHint} />
              <TextField label={w.mapUrl} name="mapUrl" type="url" defaultValue={c.mapUrl ?? ""} hint={w.mapUrlHint} />
            </div>
            <CheckboxField name="showLoyalty" label={w.showLoyalty} defaultChecked={c.showLoyalty} />
            <CheckboxField name="showBooking" label={w.showBooking} hint={w.showBookingHint} defaultChecked={c.showBooking} />
            <div>
              <SubmitButton>{w.saveContent}</SubmitButton>
            </div>
          </ActionForm>
        </div>
      </CardContent>
    </Card>
  );
}
