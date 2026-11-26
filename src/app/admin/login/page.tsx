import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { devAuthEnabled, optionalAdminContext } from "@/server/admin";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Back office" };
export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  if (await optionalAdminContext()) redirect("/admin");
  return <LoginForm devMode={devAuthEnabled()} />;
}
