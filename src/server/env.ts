import "server-only";

/**
 * Server env access. Validated lazily (on first use) so `next build` works without
 * secrets, but any request that needs a missing secret fails loudly.
 */
function required(name: string): string {
  const v = process.env[name];
  if (!v || v.includes("<")) throw new Error(`Missing or placeholder env var: ${name}`);
  return v;
}

function base64Key(name: string): Buffer {
  const buf = Buffer.from(required(name), "base64");
  if (buf.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`);
  return buf;
}

export const env = {
  get pinPepper(): Buffer {
    return base64Key("PIN_PEPPER");
  },
  get sessionSecret(): Buffer {
    return base64Key("SESSION_SECRET");
  },
  get kekCurrentVersion(): number {
    const v = Number.parseInt(required("KEK_CURRENT_VERSION"), 10);
    if (!Number.isInteger(v) || v < 1) throw new Error("KEK_CURRENT_VERSION must be a positive integer");
    return v;
  },
  kek(version: number): Buffer {
    return base64Key(`KEK_V${version}`);
  },
};
