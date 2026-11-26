import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { devAuthEnabled, optionalAdminContext } from "@/server/admin";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · Tallyo" };
export const dynamic = "force-dynamic";

export default async function AdminLoginPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if (await optionalAdminContext()) redirect("/admin");
  const notice = (await searchParams).notice?.slice(0, 200) ?? null;
  return <LoginForm devMode={devAuthEnabled()} notice={notice} />;
}
