import type { Metadata } from "next";
import { PosApp } from "@/components/pos/pos-app";

export const metadata: Metadata = { title: "Register · Tallyo" };

export default function PosPage() {
  return <PosApp />;
}
