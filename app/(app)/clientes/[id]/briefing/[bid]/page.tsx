import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { formularioSchema, type Respostas } from "@/lib/documentos";
import { formatDateTime } from "@/lib/labels";

export const metadata = { title: "Respostas do briefing" };

export default async function RespostasBriefingPage({ params }: { params: { id: string; bid: string } }) {
  const b = await prisma.briefing.findFirst({
    where: { id: params.bid, clientId: params.id },
    include: { client: { select: { nomeRazaoSocial: true } } },
  });
  if (!b) notFound();
  const modelo = formularioSchema.safeParse(b.modelo);
  if (!modelo.success) notFound();
  const r = (b.respostas ?? { campos: {}, acessos: {} }) as Respostas;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href={`/clientes/${params.id}#documentos`} className="text-sm text-accent-primary hover:underline">
          ← {b.client.nomeRazaoSocial}
        </Link>
        <h1 className="mt-1 text-2xl font-bold">Respostas do briefing</h1>
        <p className="text-sm text-text-secondary">
          {b.respondidoEm ? `Respondido em ${formatDateTime(b.respondidoEm)}` : "Ainda não respondido"} · formulário v
          {b.modeloVersao}
        </p>
      </div>
      {modelo.data.secoes.map((s) => (
        <section key={s.titulo} className="card p-6">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">{s.titulo}</h2>
          <dl className="space-y-3 text-sm">
            {s.campos.map((c) => (
              <div key={c.id}>
                <dt className="text-text-secondary">{c.rotulo}</dt>
                <dd className={`whitespace-pre-line ${r.campos?.[c.id] ? "text-text-primary" : "text-text-muted"}`}>
                  {r.campos?.[c.id] ?? (c.essencial ? "a confirmar (essencial)" : "—")}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {modelo.data.acessos && (
        <section className="card p-6">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">
            {modelo.data.acessos.titulo}
          </h2>
          <ul className="space-y-1 text-sm">
            {modelo.data.acessos.itens.map((a) => (
              <li key={a.id}>
                {r.acessos?.[a.id] ? "✅" : "⬜"} {a.plataforma}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
