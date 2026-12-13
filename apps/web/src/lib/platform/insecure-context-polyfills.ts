/**
 * Plain-HTTP LAN origins (e.g. `http://192.168.x.x:5173`) run outside a browser secure context,
 * where `crypto.randomUUID` and `navigator.clipboard` are omitted by the browser.
 *
 * Installing minimal, spec-compatible fallbacks once at app boot keeps all canvas, workbench,
 * and shell code working on LAN shares without touching native implementations on HTTPS/localhost.
 */

const UUID_V4_HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

export function generateFallbackUuid(
  getRandomValues?: (array: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>,
): `${string}-${string}-${string}-${string}-${string}` {
  const bytes = new Uint8Array(16);
  if (typeof getRandomValues === "function") {
    getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // RFC 4122 version 4 & variant 1 bits.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return (
    `${UUID_V4_HEX[bytes[0]!]!}${UUID_V4_HEX[bytes[1]!]!}${UUID_V4_HEX[bytes[2]!]!}${UUID_V4_HEX[bytes[3]!]!}-` +
    `${UUID_V4_HEX[bytes[4]!]!}${UUID_V4_HEX[bytes[5]!]!}-` +
    `${UUID_V4_HEX[bytes[6]!]!}${UUID_V4_HEX[bytes[7]!]!}-` +
    `${UUID_V4_HEX[bytes[8]!]!}${UUID_V4_HEX[bytes[9]!]!}-` +
    `${UUID_V4_HEX[bytes[10]!]!}${UUID_V4_HEX[bytes[11]!]!}${UUID_V4_HEX[bytes[12]!]!}` +
    `${UUID_V4_HEX[bytes[13]!]!}${UUID_V4_HEX[bytes[14]!]!}${UUID_V4_HEX[bytes[15]!]!}`
  ) as `${string}-${string}-${string}-${string}-${string}`;
}

export function installInsecureContextCryptoPolyfill(targetCrypto: Crypto | undefined = globalThis.crypto): boolean {
  if (!targetCrypto || typeof targetCrypto.randomUUID === "function") return false;
  const fallback = () =>
    generateFallbackUuid(
      typeof targetCrypto.getRandomValues === "function"
        ? (buf) => targetCrypto.getRandomValues(buf)
        : undefined,
    );
  try {
    Object.defineProperty(targetCrypto, "randomUUID", {
      value: fallback,
      configurable: true,
      writable: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function execCommandCopyText(text: string, targetDocument: Document | undefined = globalThis.document): boolean {
  if (!targetDocument?.body || typeof targetDocument.createElement !== "function") return false;
  const textarea = targetDocument.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  const previousActive = targetDocument.activeElement as HTMLElement | null;
  targetDocument.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof targetDocument.execCommand === "function"
      ? targetDocument.execCommand("copy")
      : false;
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousActive?.focus?.({ preventScroll: true });
  }
}

export function installInsecureContextClipboardFallback(
  targetNavigator: Navigator | undefined = globalThis.navigator,
  targetDocument: Document | undefined = globalThis.document,
): boolean {
  if (!targetNavigator || targetNavigator.clipboard) return false;
  const fallbackClipboard = {
    writeText: async (text: string): Promise<void> => {
      if (!execCommandCopyText(text, targetDocument)) {
        throw new Error("Clipboard write is unavailable in this browser context.");
      }
    },
  };
  try {
    Object.defineProperty(targetNavigator, "clipboard", {
      value: fallbackClipboard,
      configurable: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function installInsecureContextPolyfills(): void {
  installInsecureContextCryptoPolyfill();
  installInsecureContextClipboardFallback();
}
