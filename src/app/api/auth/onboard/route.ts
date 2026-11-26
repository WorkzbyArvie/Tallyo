import type { Preset } from "@/domain/modules/catalog";
import { onboardSchema } from "@/server/api/admin-schemas";
import { onboardingClaims } from "@/server/admin";
import { AppError } from "@/server/errors";
import { parseBody, route } from "@/server/http";
import { completeOnboarding } from "@/server/services/registration";

export const runtime = "nodejs";

export const POST = route(async (req) => {
  const claims = await onboardingClaims();
  if (!claims) throw new AppError("UNAUTHENTICATED", "Your verification expired. Log in again to continue.");
  const b = await parseBody(req, onboardSchema);
  await completeOnboarding(claims, { ...b, preset: b.preset as Preset, branchAddress: b.branchAddress ?? null, tin: b.tin ?? null });
  return { next: "/admin" };
});
