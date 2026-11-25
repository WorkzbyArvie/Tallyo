import type { Metadata } from "next";
import { PosApp } from "@/components/pos/pos-app";

export const metadata: Metadata = { title: "Register · Integrated POS" };

export default function PosPage() {
  return <PosApp />;
}
