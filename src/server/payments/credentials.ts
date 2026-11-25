import "server-only";
import type { GatewayProvider } from "@prisma/client";
import { auditFrom, logActivity } from "../audit";
import type { BackOfficeContext } from "../context";
import { prisma } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { envelopeDecrypt, envelopeEncrypt } from "../security/crypto";
import { requirePermission } from "../services/auth";
import type { GatewayAdapter } from "./gateway";
import { PayMongoAdapter } from "./paymongo";

interface SecretBundle {
  secretKey: string;
  webhookSecret: string;
}

const aadFor = (tenantId: string, provider: GatewayProvider, isLive: boolean) => `${tenantId}:${provider}:${isLive ? "live" : "test"}`;

/** Owner saves/rotates gateway keys. Secrets are envelope-encrypted; only the public key is stored in clear. */
export async function saveGatewayCredential(
  ctx: BackOfficeContext,
  input: { provider: GatewayProvider; isLive: boolean; publicKey?: string | null; secretKey: string; webhookSecret: string; webhookId?: string | null },
): Promise<void> {
  requirePermission(ctx, "gateway.manage");
  if (input.provider === "PAYMONGO") {
    const expected = input.isLive ? "sk_live_" : "sk_test_";
    if (!input.secretKey.startsWith(expected)) throw new AppError("BAD_REQUEST", `Secret key must start with ${expected}`);
    if (!input.webhookSecret.trim()) throw new AppError("BAD_REQUEST", "Webhook secret is required");
  }
  const version = env.kekCurrentVersion;
  const bundle: SecretBundle = { secretKey: input.secretKey.trim(), webhookSecret: input.webhookSecret.trim() };
  const enc = envelopeEncrypt(JSON.stringify(bundle), env.kek(version), version, aadFor(ctx.tenantId, input.provider, input.isLive));

  await prisma.$transaction(async (tx) => {
    await tx.gatewayCredential.upsert({
      where: { tenantId_provider_isLive: { tenantId: ctx.tenantId, provider: input.provider, isLive: input.isLive } },
      create: { tenantId: ctx.tenantId, provider: input.provider, isLive: input.isLive, publicKey: input.publicKey ?? null, webhookId: input.webhookId ?? null, ...enc },
      update: { publicKey: input.publicKey ?? null, webhookId: input.webhookId ?? null, ...enc },
    });
    // Never log secrets — only which credential changed.
    await logActivity(tx, { ...auditFrom(ctx), actionType: "GATEWAY_CREDENTIAL_UPDATED", entityType: "GatewayCredential", metadata: { provider: input.provider, isLive: input.isLive } });
  });
}

export interface LoadedCredential {
  isLive: boolean;
  secrets: SecretBundle;
}

/** All credentials for a provider (live first). Webhook verification tries each. */
export async function loadGatewayCredentials(tenantId: string, provider: GatewayProvider): Promise<LoadedCredential[]> {
  const rows = await prisma.gatewayCredential.findMany({ where: { tenantId, provider }, orderBy: { isLive: "desc" } });
  return rows.map((r) => ({
    isLive: r.isLive,
    secrets: JSON.parse(envelopeDecrypt(r, env.kek(r.kekVersion), aadFor(tenantId, provider, r.isLive))) as SecretBundle,
  }));
}

/** Active credential = live if configured, otherwise test. */
export async function gatewayFor(tenantId: string, provider: GatewayProvider = "PAYMONGO"): Promise<{ adapter: GatewayAdapter; isLive: boolean }> {
  const creds = await loadGatewayCredentials(tenantId, provider);
  const active = creds[0];
  if (!active) throw new AppError("BAD_REQUEST", "Online payments are not configured. Add your PayMongo keys in Settings → Payments.");
  return { adapter: new PayMongoAdapter(active.secrets.secretKey), isLive: active.isLive };
}

/** Re-encrypt every credential under the current KEK (run after adding KEK_V{n+1}; keep old KEKs until it finishes). */
export async function rotateGatewayKek(): Promise<number> {
  const version = env.kekCurrentVersion;
  const rows = await prisma.gatewayCredential.findMany({ where: { kekVersion: { not: version } } });
  for (const r of rows) {
    const aad = aadFor(r.tenantId, r.provider, r.isLive);
    const plain = envelopeDecrypt(r, env.kek(r.kekVersion), aad);
    const enc = envelopeEncrypt(plain, env.kek(version), version, aad);
    await prisma.gatewayCredential.update({ where: { id: r.id }, data: enc });
  }
  return rows.length;
}
