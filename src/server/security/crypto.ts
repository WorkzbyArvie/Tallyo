import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

// ---------------------------------------------------------------------------
// Constant-time helpers
// ---------------------------------------------------------------------------
export function safeEqual(a: string | Buffer, b: string | Buffer): boolean {
  const ba = Buffer.isBuffer(a) ? a : Buffer.from(a);
  const bb = Buffer.isBuffer(b) ? b : Buffer.from(b);
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba); // keep timing roughly uniform
    return false;
  }
  return timingSafeEqual(ba, bb);
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(key: string | Buffer, data: string | Buffer): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

// ---------------------------------------------------------------------------
// Staff PIN hashing: scrypt(pin || pepper, per-staff salt)
// Stored format: scrypt$N$r$p$saltB64$hashB64
// ---------------------------------------------------------------------------
const PIN_RE = /^\d{4,6}$/;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, keyLen: 32 } as const;

function scrypt(password: Buffer, salt: Buffer, keyLen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, keyLen, { ...opts, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export function assertValidPinFormat(pin: string): void {
  if (!PIN_RE.test(pin)) throw new RangeError("PIN must be 4–6 digits");
}

export async function hashPin(pin: string, pepper: Buffer): Promise<string> {
  assertValidPinFormat(pin);
  const salt = randomBytes(16);
  const key = await scrypt(Buffer.concat([Buffer.from(pin), pepper]), salt, SCRYPT.keyLen, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPin(pin: string, stored: string, pepper: Buffer): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, "base64");
  if (!PIN_RE.test(pin)) {
    // Still burn comparable CPU so format errors are not a timing oracle.
    await scrypt(Buffer.from("000000"), Buffer.from(saltB64, "base64"), expected.length, SCRYPT);
    return false;
  }
  const key = await scrypt(Buffer.concat([Buffer.from(pin), pepper]), Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return safeEqual(key, expected);
}

// ---------------------------------------------------------------------------
// Opaque random tokens (device pairing). Only sha256(token) is persisted.
// ---------------------------------------------------------------------------
export function newOpaqueToken(bytes = 32): { token: string; hash: string } {
  const token = randomBytes(bytes).toString("base64url");
  return { token, hash: sha256Hex(token) };
}

// ---------------------------------------------------------------------------
// Signed session tokens (HMAC-SHA256, compact "payloadB64url.sigB64url").
// Used for short-lived staff PIN sessions and manager-approval tokens.
// ---------------------------------------------------------------------------
export interface SignedClaims {
  typ: string;
  exp: number; // epoch seconds
  [k: string]: unknown;
}

export function signToken(claims: SignedClaims, secret: Buffer): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyToken<T extends SignedClaims>(token: string, secret: Buffer, typ: string, nowMs = Date.now()): T | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  let claims: T;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
  if (claims.typ !== typ || typeof claims.exp !== "number" || claims.exp * 1000 <= nowMs) return null;
  return claims;
}

// ---------------------------------------------------------------------------
// Envelope encryption: AES-256-GCM data key (DEK) per record, wrapped by KEK.
// ---------------------------------------------------------------------------
export interface EnvelopeCiphertext {
  ciphertext: string;
  iv: string;
  authTag: string;
  wrappedDek: string; // base64(iv(12) | tag(16) | encDek(32))
  kekVersion: number;
}

function gcmEncrypt(key: Buffer, plaintext: Buffer, aad: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, ct, tag: cipher.getAuthTag() };
}

function gcmDecrypt(key: Buffer, iv: Buffer, ct: Buffer, tag: Buffer, aad: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

/**
 * `aad` binds ciphertext to its owner (e.g. `${tenantId}:${provider}`) so a row
 * copied to another tenant fails to decrypt.
 */
export function envelopeEncrypt(plaintext: string, kek: Buffer, kekVersion: number, aad: string): EnvelopeCiphertext {
  const dek = randomBytes(32);
  const aadBuf = Buffer.from(aad);
  const data = gcmEncrypt(dek, Buffer.from(plaintext, "utf8"), aadBuf);
  const wrapped = gcmEncrypt(kek, dek, aadBuf);
  dek.fill(0);
  return {
    ciphertext: data.ct.toString("base64"),
    iv: data.iv.toString("base64"),
    authTag: data.tag.toString("base64"),
    wrappedDek: Buffer.concat([wrapped.iv, wrapped.tag, wrapped.ct]).toString("base64"),
    kekVersion,
  };
}

export function envelopeDecrypt(env: EnvelopeCiphertext, kek: Buffer, aad: string): string {
  const aadBuf = Buffer.from(aad);
  const w = Buffer.from(env.wrappedDek, "base64");
  const dek = gcmDecrypt(kek, w.subarray(0, 12), w.subarray(28), w.subarray(12, 28), aadBuf);
  try {
    return gcmDecrypt(
      dek,
      Buffer.from(env.iv, "base64"),
      Buffer.from(env.ciphertext, "base64"),
      Buffer.from(env.authTag, "base64"),
      aadBuf,
    ).toString("utf8");
  } finally {
    dek.fill(0);
  }
}
