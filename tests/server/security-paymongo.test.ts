import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Dec } from "@/domain/money/decimal";
import { GatewayError, toCentavos } from "@/server/payments/gateway";
import { PayMongoAdapter, mapIntentStatus, parsePayMongoEvent, verifyPayMongoSignature } from "@/server/payments/paymongo";
import { envelopeDecrypt, envelopeEncrypt, hashPin, newOpaqueToken, sha256Hex, signToken, verifyPin, verifyToken } from "@/server/security/crypto";

const pepper = randomBytes(32);

describe("PIN hashing", () => {
  it("verifies the right PIN only; hashes are salted", async () => {
    const h1 = await hashPin("1234", pepper);
    const h2 = await hashPin("1234", pepper);
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPin("1234", h1, pepper)).toBe(true);
    expect(await verifyPin("1235", h1, pepper)).toBe(false);
    expect(await verifyPin("1234", h1, randomBytes(32))).toBe(false); // pepper matters
    expect(await verifyPin("12ab", h1, pepper)).toBe(false);
  });
  it("rejects bad PIN formats at creation", async () => {
    await expect(hashPin("123", pepper)).rejects.toThrow();
    await expect(hashPin("1234567", pepper)).rejects.toThrow();
  });
});

describe("tokens", () => {
  const secret = randomBytes(32);
  it("signed session tokens: valid, tampered, expired, wrong type", () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const tok = signToken({ typ: "staff", exp, sid: "s1" }, secret);
    expect(verifyToken(tok, secret, "staff")?.sid).toBe("s1");
    expect(verifyToken(tok, secret, "approval")).toBeNull();
    expect(verifyToken(tok.replace(/.$/, (c) => (c === "A" ? "B" : "A")), secret, "staff")).toBeNull();
    expect(verifyToken(tok, secret, "staff", (exp + 1) * 1000)).toBeNull();
    expect(verifyToken(tok, randomBytes(32), "staff")).toBeNull();
  });
  it("opaque device tokens store only a hash", () => {
    const { token, hash } = newOpaqueToken();
    expect(hash).toBe(sha256Hex(token));
    expect(hash).not.toContain(token);
  });
});

describe("envelope encryption", () => {
  const kek = randomBytes(32);
  it("round-trips and binds to AAD", () => {
    const enc = envelopeEncrypt('{"secretKey":"sk_test_x"}', kek, 1, "tenantA:PAYMONGO:test");
    expect(enc.ciphertext).not.toContain("sk_test");
    expect(envelopeDecrypt(enc, kek, "tenantA:PAYMONGO:test")).toBe('{"secretKey":"sk_test_x"}');
    expect(() => envelopeDecrypt(enc, kek, "tenantB:PAYMONGO:test")).toThrow();
    expect(() => envelopeDecrypt(enc, randomBytes(32), "tenantA:PAYMONGO:test")).toThrow();
  });
});

describe("PayMongo webhook signatures", () => {
  const secret = "whsk_test_secret";
  const body = JSON.stringify({ data: { id: "evt_1", attributes: { type: "payment.paid", livemode: false } } });
  const now = 1_790_000_000_000;
  const t = Math.floor(now / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

  it("accepts t/te format in test mode, rejects li slot, tampering, and stale timestamps", () => {
    expect(verifyPayMongoSignature(body, `t=${t},te=${sig},li=`, secret, { livemode: false, nowMs: now })).toBe(true);
    expect(verifyPayMongoSignature(body, `t=${t},te=,li=${sig}`, secret, { livemode: false, nowMs: now })).toBe(false);
    expect(verifyPayMongoSignature(body + " ", `t=${t},te=${sig}`, secret, { livemode: false, nowMs: now })).toBe(false);
    expect(verifyPayMongoSignature(body, `t=${t},te=${sig}`, secret, { livemode: false, nowMs: now + 10 * 60_000 })).toBe(false);
    expect(verifyPayMongoSignature(body, `t=${t},te=${sig}`, "other", { livemode: false, nowMs: now })).toBe(false);
  });
  it("accepts bare-hex format over raw body", () => {
    const bare = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyPayMongoSignature(body, bare, secret, { livemode: false })).toBe(true);
    expect(verifyPayMongoSignature(body, null, secret, { livemode: false })).toBe(false);
  });
});

describe("PayMongo event parsing", () => {
  const evt = (type: string, attrs: Record<string, unknown>, id = "pay_1") =>
    JSON.stringify({ data: { id: "evt_9", attributes: { type, livemode: true, data: { id, type: "payment", attributes: attrs } } } });

  it("payment.paid", () => {
    expect(parsePayMongoEvent(evt("payment.paid", { payment_intent_id: "pi_1", amount: 11200, status: "paid" }))).toMatchObject({
      kind: "payment",
      status: "CAPTURED",
      intentId: "pi_1",
      providerPaymentId: "pay_1",
      amountCentavos: 11200,
      livemode: true,
    });
  });
  it("both QR expiry names and both refund names are handled", () => {
    expect(parsePayMongoEvent(evt("qrph.expired", { payment_intent_id: "pi_1" }))).toMatchObject({ kind: "payment", status: "EXPIRED" });
    expect(parsePayMongoEvent(evt("qr.expired", { payment_intent_id: "pi_1" }))).toMatchObject({ kind: "payment", status: "EXPIRED" });
    expect(parsePayMongoEvent(evt("payment.refund.updated", { status: "succeeded", payment_id: "pay_1" }, "ref_1"))).toMatchObject({ kind: "refund", providerRefundId: "ref_1", status: "COMPLETED" });
    expect(parsePayMongoEvent(evt("source.chargeable", {}))).toMatchObject({ kind: "ignored" });
  });
  it("intent status mapping", () => {
    expect(mapIntentStatus("succeeded", false)).toBe("CAPTURED");
    expect(mapIntentStatus("awaiting_payment_method", true)).toBe("FAILED");
    expect(mapIntentStatus("awaiting_next_action", false)).toBe("PENDING");
  });
});

describe("PayMongo adapter (HTTP shape)", () => {
  it("creates intent -> qrph method -> attach with idempotency keys and Basic auth", async () => {
    const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    const responses = [
      { data: { id: "pi_1", attributes: { client_key: "pi_1_client_x" } } },
      { data: { id: "pm_1" } },
      { data: { id: "pi_1", attributes: { status: "awaiting_next_action", next_action: { type: "consume_qr", code: { image_url: "iVBORw0KGgo" } } } } },
    ];
    const fakeFetch = async (url: string, init: { headers: Record<string, string>; body?: string }) => {
      calls.push({ url, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
      return { ok: true, status: 200, json: async () => responses[calls.length - 1] };
    };
    const a = new PayMongoAdapter("sk_test_abc", fakeFetch);
    const out = await a.createIntent({ amount: new Dec("112.00"), method: "qrph", description: "Order X", paymentId: "p1", orderId: "o1", expirySeconds: 900 });

    expect(out.intentId).toBe("pi_1");
    expect(out.qrImage).toBe("data:image/png;base64,iVBORw0KGgo");
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.paymongo.com/v1/payment_intents",
      "https://api.paymongo.com/v1/payment_methods",
      "https://api.paymongo.com/v1/payment_intents/pi_1/attach",
    ]);
    expect(calls[0]!.headers.Authorization).toBe(`Basic ${Buffer.from("sk_test_abc:").toString("base64")}`);
    expect(calls[0]!.headers["Idempotency-Key"]).toBe("p1:intent");
    expect(calls[0]!.body).toMatchObject({ data: { attributes: { amount: 11200, currency: "PHP", payment_method_allowed: ["qrph"] } } });
    expect(calls[1]!.body).toMatchObject({ data: { attributes: { type: "qrph", expiry_seconds: 900 } } });
    expect(calls[2]!.body).toMatchObject({ data: { attributes: { payment_method: "pm_1", client_key: "pi_1_client_x" } } });
  });

  it("surfaces provider errors as GatewayError", async () => {
    const a = new PayMongoAdapter("sk_test_abc", async () => ({ ok: false, status: 400, json: async () => ({ errors: [{ code: "parameter_invalid", detail: "bad" }] }) }));
    await expect(a.retrieveIntent("pi_x")).rejects.toBeInstanceOf(GatewayError);
  });

  it("centavos conversion is exact", () => {
    expect(toCentavos(new Dec("0.01"))).toBe(1);
    expect(toCentavos(new Dec("1234.56"))).toBe(123456);
    expect(() => toCentavos(new Dec("1.005"))).toThrow();
  });
});
