export const metadata = { title: "Política de privacidad", alternates: { canonical: "/legal/privacidad" } };

export default function Privacy() {
  return (
    <>
      <h1>Política de privacidad</h1>
      <p className="text-muted-foreground">Versión 2026-12. Borrador pendiente de revisión legal.</p>
      <h2>Datos que recopilamos</h2>
      <p>Solo lo necesario: tu nombre (para que el negocio te reconozca), tu correo (para recuperar tus tarjetas en otro dispositivo) y, opcionalmente, tu teléfono. Además, el historial de sellos y recompensas de cada tarjeta.</p>
      <h2>Quién los ve</h2>
      <p>Cada negocio solo ve los datos de los clientes inscritos en sus propios programas. Ningún negocio puede ver tus tarjetas de otros negocios.</p>
      <h2>Tus derechos</h2>
      <p>Puedes solicitar al negocio una copia de tus datos o su eliminación. Al eliminarlos, tus datos personales se anonimizan y tus tarjetas en ese negocio quedan revocadas.</p>
      <h2>Seguridad</h2>
      <p>No usamos contraseñas para clientes: el acceso se hace con enlaces de un solo uso enviados a tu correo. Las comunicaciones van cifradas.</p>
    </>
  );
}
