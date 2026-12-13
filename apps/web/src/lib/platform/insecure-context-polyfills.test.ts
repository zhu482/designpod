// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  generateFallbackUuid,
  installInsecureContextClipboardFallback,
  installInsecureContextCryptoPolyfill,
} from "./insecure-context-polyfills";

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("insecure-context LAN polyfills", () => {
  it("generates RFC 4122 v4 UUIDs using getRandomValues and Math.random fallback", () => {
    const withRandomValues = generateFallbackUuid((buf) => {
      for (let i = 0; i < buf.length; i += 1) buf[i] = i * 11;
      return buf;
    });
    expect(withRandomValues).toMatch(UUID_V4_RE);
    expect(generateFallbackUuid(undefined)).toMatch(UUID_V4_RE);
  });

  it("installs crypto.randomUUID only when missing and never overwrites a native implementation", () => {
    const insecureCrypto = {
      getRandomValues: <T extends ArrayBufferView>(arr: T): T => arr,
    } as unknown as Crypto;
    expect(installInsecureContextCryptoPolyfill(insecureCrypto)).toBe(true);
    expect(typeof insecureCrypto.randomUUID).toBe("function");
    expect(insecureCrypto.randomUUID()).toMatch(UUID_V4_RE);

    const nativeUuid = vi.fn(() => "11111111-2222-4333-8444-555555555555" as const);
    const secureCrypto = { randomUUID: nativeUuid } as unknown as Crypto;
    expect(installInsecureContextCryptoPolyfill(secureCrypto)).toBe(false);
    expect(secureCrypto.randomUUID()).toBe("11111111-2222-4333-8444-555555555555");
    expect(nativeUuid).toHaveBeenCalledTimes(1);
  });

  it("installs navigator.clipboard.writeText fallback on plain HTTP LAN and copies via execCommand", async () => {
    const fakeNavigator = {} as Navigator;
    const originalExecCommand = document.execCommand;
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    try {
      expect(installInsecureContextClipboardFallback(fakeNavigator, document)).toBe(true);
      await expect(fakeNavigator.clipboard.writeText("http://192.168.1.10:5173")).resolves.toBeUndefined();
      expect(execCommand).toHaveBeenCalledWith("copy");

      // Existing native clipboard stays untouched.
      const nativeWrite = vi.fn(async () => undefined);
      const secureNavigator = { clipboard: { writeText: nativeWrite } } as unknown as Navigator;
      expect(installInsecureContextClipboardFallback(secureNavigator, document)).toBe(false);
      await secureNavigator.clipboard.writeText("ok");
      expect(nativeWrite).toHaveBeenCalledWith("ok");
    } finally {
      Object.defineProperty(document, "execCommand", { value: originalExecCommand, configurable: true });
    }
  });
});
