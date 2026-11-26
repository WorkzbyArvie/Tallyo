import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { onboardingClaims, optionalAdminContext } from "@/server/admin";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Set up your business · Tallyo" };
export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  if (await optionalAdminContext()) redirect("/admin");
  const claims = await onboardingClaims();
  if (!claims) redirect("/admin/login?notice=" + encodeURIComponent("Log in to finish setting up your business."));
  return <OnboardingForm email={claims.email} initial={{ businessName: claims.businessName ?? "", ownerName: claims.ownerName ?? "", preset: claims.preset ?? "CAFE_QSR" }} />;
}
