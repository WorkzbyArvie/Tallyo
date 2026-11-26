import { gatewaySchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { saveGatewayCredential } from "@/server/payments/credentials";

export const runtime = "nodejs";

/** Secrets are envelope-encrypted on save and never returned by any endpoint. */
export const PUT = route(async (req) => {
  const ctx = await adminContext();
  const b = await parseBody(req, gatewaySchema);
  await saveGatewayCredential(ctx, { provider: b.provider, isLive: b.isLive, publicKey: b.publicKey ?? null, secretKey: b.secretKey, webhookSecret: b.webhookSecret, webhookId: b.webhookId ?? null });
  return { saved: true };
});
