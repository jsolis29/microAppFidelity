/**
 * Muestra un correo electrónico como dos nodos de texto ("usuario" + "@dominio"). En el HTML del
 * servidor React los separa con un comentario (`usuario<!-- -->@dominio`), así que proxies como
 * Cloudflare no lo reconocen ni lo reescriben ("Email Address Obfuscation"), lo que rompería la
 * hidratación. En pantalla y al copiarlo se ve igual. Usar siempre que se muestre un correo.
 */
export function Email({ value }: { value: string }) {
  const at = value.indexOf("@");
  if (at <= 0) return <>{value}</>;
  return (
    <>
      {value.slice(0, at)}
      {value.slice(at)}
    </>
  );
}
