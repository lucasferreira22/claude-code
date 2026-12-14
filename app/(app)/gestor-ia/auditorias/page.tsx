import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { PLATAFORMAS, STATUS_LABEL, ultimasAuditorias } from "@/lib/auditoria";
import { formatDate } from "@/lib/labels";
import { Delta, FaixaBadge } from "@/components/auditoria-ui";

export const dynamic = "force-dynamic";

const num = (v: unknown) => (v == null ? null : Number(v));

export default async function AuditoriasPage() {
  const [linhas, ativos] = await Promise.all([
    ultimasAuditorias(),
    prisma.client.findMany({
      where: { categoria: "RECORRENTE", stage: { contaComoAtivo: true } },
      select: { id: true, nomeRazaoSocial: true },
      orderBy: { nomeRazaoSocial: "asc" },
    }),
  ]);
  const auditados = new Set(linhas.map((l) => l.atual.clientId));
  const semAuditoria = ativos.filter((c) => !auditados.has(c.id));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Auditorias</h1>
        <p className="text-sm text-text-secondary">
          Auditoria de conta Meta e Google feita pelo Claude com o checklist do playbook. O CRM
          calcula a nota por pilar, a cobertura (quanto foi de fato conferido) e as prioridades.
          Para rodar, peça no Claude: <em>“faz a auditoria Meta do cliente X”</em>.
        </p>
      </div>

      {linhas.length === 0 ? (
        <div className="card p-6 text-sm text-text-secondary">Nenhuma auditoria ainda.</div>
      ) : (
        <section className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border-subtle text-left text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">Plataforma</th>
                <th className="px-4 py-3">Nota</th>
                <th className="px-4 py-3">Cobertura</th>
                <th className="px-4 py-3">Quando</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {linhas.map(({ atual, anterior }) => {
                const nota = num(atual.notaGeral);
                return (
                  <tr key={atual.id} className="hover:bg-surface-elevated">
                    <td className="px-4 py-3">
                      <Link href={`/gestor-ia/auditorias/${atual.id}`} className="font-medium hover:underline">
                        {atual.client.nomeRazaoSocial}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{PLATAFORMAS[atual.plataforma as "META" | "GOOGLE"]?.nome ?? atual.plataforma}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold tabular-nums">{nota == null ? "—" : nota.toLocaleString("pt-BR")}</span>
                        <FaixaBadge nota={nota} />
                      </div>
                      <Delta atual={nota} anterior={num(anterior?.notaGeral)} />
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {Number(atual.cobertura).toLocaleString("pt-BR")}%
                      <p className="text-xs text-text-muted">{STATUS_LABEL[atual.status] ?? atual.status}</p>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">{formatDate(atual.criadoEm)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {semAuditoria.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">
            Clientes ativos sem auditoria ({semAuditoria.length})
          </h2>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {semAuditoria.map((c) => (
              <Link key={c.id} href={`/clientes/${c.id}`} className="text-text-secondary hover:underline">
                {c.nomeRazaoSocial}
              </Link>
            ))}
          </p>
        </section>
      )}
    </div>
  );
}
