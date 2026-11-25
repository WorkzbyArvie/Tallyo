import { handlePayMongoWebhook } from "@/server/payments/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  // Signature is computed over the exact bytes: read raw text, never re-serialize.
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return Response.json({ ok: false }, { status: 413 });
  const out = await handlePayMongoWebhook(tenantId, raw, req.headers.get("paymongo-signature"));
  return Response.json(out.body, { status: out.status });
}
