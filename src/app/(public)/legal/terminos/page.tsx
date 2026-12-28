export const metadata = { title: "Términos y condiciones", alternates: { canonical: "/legal/terminos" } };

// Texto base para revisión legal antes del lanzamiento comercial (ver PROGRESS.md).
export default function Terms() {
  return (
    <>
      <h1>Términos y condiciones</h1>
      <p className="text-muted-foreground">Versión 2026-12. Borrador pendiente de revisión legal.</p>
      <h2>1. El servicio</h2>
      <p>MiClubCR permite a negocios ofrecer programas de fidelización con tarjetas digitales de sellos. Cada negocio define sus programas, recompensas y condiciones particulares, que se muestran antes de obtener la tarjeta.</p>
      <h2>2. Tarjetas y recompensas</h2>
      <p>Los sellos los registra exclusivamente el personal autorizado del negocio. Las recompensas las otorga y canjea el negocio emisor según las condiciones de su programa, incluidas sus fechas de vigencia y reglas de vencimiento.</p>
      <h2>3. Uso indebido</h2>
      <p>Está prohibido manipular tarjetas, códigos QR o el sistema para obtener sellos o recompensas no autorizados. El negocio puede revocar tarjetas ante uso indebido.</p>
      <h2>4. Responsabilidad</h2>
      <p>Cada negocio es responsable de cumplir las promociones que ofrece. MiClubCR actúa como proveedor tecnológico.</p>
    </>
  );
}
