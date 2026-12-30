import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import nodemailer from "nodemailer";
import { afterEach, describe, expect, it } from "vitest";
import { smtpOptions } from "@/server/email";

let server: Server | undefined;
const sockets: Socket[] = [];

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.destroy());
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

describe("smtpOptions", () => {
  it("por defecto espera segundos, no minutos", () => {
    expect(smtpOptions("smtp://localhost:25")).toEqual({
      url: "smtp://localhost:25",
      dnsTimeout: 10_000,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  });

  it("abandona el envío si el servidor acepta la conexión pero no responde", async () => {
    server = createServer((s) => void sockets.push(s));
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;

    const transport = nodemailer.createTransport(smtpOptions(`smtp://127.0.0.1:${port}`, 200));
    await expect(
      transport.sendMail({ from: "a@test.local", to: "b@test.local", subject: "x", text: "x" }),
    ).rejects.toMatchObject({ code: "ETIMEDOUT" });
    expect(sockets).toHaveLength(1); // la URL se respetó: sí llegó a este servidor
  }, 5_000);
});
