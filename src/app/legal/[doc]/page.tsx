import Link from "next/link";
import { notFound } from "next/navigation";

import { LEGAL_DOCS as DOCS } from "@/components/legal/docs";

export function generateStaticParams() {
  return Object.keys(DOCS).map((doc) => ({ doc }));
}

export default async function LegalPage({ params }: { params: Promise<{ doc: string }> }) {
  const d = DOCS[(await params).doc];
  if (!d) notFound();
  return (
    <main className="bg-orbit min-h-dvh px-5 py-16">
      <article className="glass mx-auto max-w-2xl rounded-2xl border border-border p-8">
        <Link href="/" className="text-sm font-semibold tracking-tight">
          ← TALLYO
        </Link>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight">{d.title}</h1>
        <p className="mt-2 text-sm text-warning">Draft: to be reviewed by counsel before launch.</p>
        <div className="mt-6 flex flex-col gap-4 text-muted-foreground">
          {d.body.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </article>
    </main>
  );
}
