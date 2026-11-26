"use client";

import { kv } from "./idb";

/**
 * Offline unlock. After a successful ONLINE PIN sign-in, the register stores a slow
 * PBKDF2 verifier of the PIN on this device. While offline, only the staff member who
 * still holds the server session on this register can unlock with it, so every offline
 * sale stays attributed to the person who made it. The verifier never leaves the device
 * and is not the server's PIN hash (different salt, pepper-free, device-local).
 */
const ITERATIONS = 210_000;
const key = (staffId: string) => `pinv:${staffId}`;

interface Verifier {
  salt: string;
  hash: string;
  iterations: number;
}

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, 256);
  return b64(bits);
}

export async function rememberPin(staffId: string, pin: string): Promise<void> {
  if (!crypto.subtle) return; // non-secure context: offline unlock unavailable
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await kv.set(key(staffId), { salt: b64(salt), hash: await derive(pin, salt, ITERATIONS), iterations: ITERATIONS } satisfies Verifier);
}

export async function checkPinOffline(staffId: string, pin: string): Promise<boolean> {
  const v = await kv.get<Verifier>(key(staffId));
  if (!v || !crypto.subtle) return false;
  const h = await derive(pin, unb64(v.salt), v.iterations);
  // Constant-time-ish compare (local only).
  let diff = h.length ^ v.hash.length;
  for (let i = 0; i < Math.min(h.length, v.hash.length); i++) diff |= h.charCodeAt(i) ^ v.hash.charCodeAt(i);
  return diff === 0;
}
