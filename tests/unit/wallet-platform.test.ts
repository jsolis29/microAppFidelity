import { describe, expect, it } from "vitest";
import { detectPlatform, walletChoices } from "@/lib/wallet-platform";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const BOTH = { apple: true, google: true };

describe("detectPlatform", () => {
  it("reconoce iPhone (Safari y Chrome), Android y computadoras", () => {
    expect(detectPlatform(IPHONE)).toBe("ios");
    expect(detectPlatform(IPHONE_CHROME)).toBe("ios");
    expect(detectPlatform(ANDROID)).toBe("android");
    expect(detectPlatform(DESKTOP)).toBe("other");
    expect(detectPlatform(null)).toBe("other");
  });
});

describe("walletChoices", () => {
  it("iPhone: Apple Wallet destacado; Google como alternativa", () => {
    expect(walletChoices("ios", BOTH)).toEqual({ primary: ["apple"], others: ["google"] });
  });

  it("Android: Google Wallet destacado; Apple como alternativa", () => {
    expect(walletChoices("android", BOTH)).toEqual({ primary: ["google"], others: ["apple"] });
  });

  it("computadora: ambos destacados", () => {
    expect(walletChoices("other", BOTH)).toEqual({ primary: ["apple", "google"], others: [] });
  });

  it("nunca ofrece un wallet sin credenciales", () => {
    expect(walletChoices("ios", { apple: false, google: true })).toEqual({ primary: [], others: ["google"] });
    expect(walletChoices("android", { apple: false, google: false })).toEqual({ primary: [], others: [] });
    expect(walletChoices("other", { apple: true, google: false })).toEqual({ primary: ["apple"], others: [] });
  });
});
