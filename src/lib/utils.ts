import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2 });

/** Display only. Input is a decimal string from the server/engine; no arithmetic happens here. */
export function formatPeso(amount: string | number | null | undefined): string {
  const n = typeof amount === "number" ? amount : Number(amount ?? 0);
  return peso.format(Number.isFinite(n) ? n : 0);
}

export function newKey(): string {
  return crypto.randomUUID();
}
