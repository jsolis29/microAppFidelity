import { describe, expect, it } from "vitest";
import { clientIp, ipKey } from "@/server/lib/client-ip";

describe("clientIp", () => {
  it("usa la entrada que agregó el proxy, no la que escribe el visitante", () => {
    expect(clientIp("198.51.100.9", 1)).toBe("198.51.100.9");
    expect(clientIp("203.0.113.7, 198.51.100.9", 1)).toBe("198.51.100.9");
    expect(clientIp("203.0.113.7, 198.51.100.9, 10.0.0.1", 2)).toBe("198.51.100.9");
    expect(clientIp("198.51.100.9", 2)).toBe("198.51.100.9");
  });
  it("sin cabecera o con algo que no es una IP devuelve null", () => {
    for (const v of [null, "", ",", "hola", "1.2.3.4, <script>"]) expect(clientIp(v, 1)).toBeNull();
  });
});

describe("ipKey", () => {
  it("IPv4 completa, IPv6 por /64", () => {
    expect(ipKey("198.51.100.9")).toBe("198.51.100.9");
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:0DB8:1:2:ffff:1:2:3")).toBe(ipKey("2001:db8:1:2::9"));
    expect(ipKey("2001:db8:1:3::1")).not.toBe(ipKey("2001:db8:1:2::1"));
    expect(ipKey("::1")).toBe("0:0:0:0::/64");
  });
  it("una IPv4 escrita como IPv6 no se agrupa con otras", () => {
    expect(ipKey("::ffff:198.51.100.9")).not.toBe(ipKey("::ffff:198.51.100.10"));
  });
  it("sin IP, una clave común", () => expect(ipKey(null)).toBe("unknown"));
});
