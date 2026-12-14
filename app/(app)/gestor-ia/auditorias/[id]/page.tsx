import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  controlesDe,
  ESTADO_LABEL,
  pilaresDe,
  PLATAFORMAS,
  QUADRANTES,
  SEV_LABEL,
  STATUS_LABEL,
  type ControleAvaliado,
} from "@/lib/auditoria";
import { formatDate, formatDateTime } from "@/lib/labels";
import { BarraNota, Delta, FaixaBadge } from "@/components/auditoria-ui";

export const dynamic = "force-dynamic";

const num = (v: unknown) => (v == null ? null : Number(v));

function ItemControle({ c, mostrarCorrecao = true }: { c: ControleAvaliado; mostrarCorrecao?: boolean }) {
  return (
    <li className="space-y-1 py-2">
      <p className="text-sm">
        <span className="mr-2 font-mono text-xs text-text-muted">{c.id}</span>
        <span className="font-medium text-text-primary">{c.titulo}</span>{" "}
        <span className="text-xs text-text-muted">· {SEV_LABEL[c.sev] ?? c.sev}</span>
      </p>
      {c.evidencia && <p className="text-sm text-text-secondary">Evidência: {c.evidencia}</p>}
      {mostrarCorrecao && c.corrigir && <p className="text-sm text-text-secondary">Como corrigir: {c.corrigir}</p>}
    </li>
  );
}

export default async function AuditoriaPage({ params }: { params: { id: string } }) {
  const a = await prisma.auditoria.findUnique({
    where: { id: params.id },
    include: {
      client: { select: { id: true, nomeRazaoSocial: true } },
      sugestoes: { select: { id: true, titulo: true, status: true, aplicadaEm: true }, orderBy: { criadoEm: "asc" } },
    },
  });
  if (!a) notFound();
  const anterior = await prisma.auditoria.findFirst({
    where: { clientId: a.clientId, plataforma: a.plataforma, criadoEm: { lt: a.criadoEm } },
    orderBy: { criadoEm: "desc" },
    select: { id: true, notaGeral: true, pilares: true, criadoEm: true },
  });
  const pilares = pilaresDe(a.pilares);
  const pilaresAnt = new Map(pilaresDe(anterior?.pilares ?? null).map((p) => [p.key, p.nota]));
  const controles = controlesDe(a.controles);
  const reprovados = controles.filter((c) => c.estado === "fail");
  const pendentes = controles.filter((c) => c.estado === "unknown").sort((x, y) => (y.sev === "critico" ? 1 : 0) - (x.sev === "critico" ? 1 : 0));
  const aprovados = controles.filter((c) => c.estado === "pass");
  const nota = num(a.notaGeral);
  const nomePilar = new Map(pilares.map((p) => [p.key, p.nome]));
  const plataforma = PLATAFORMAS[a.plataforma as "META" | "GOOGLE"]?.nome ?? a.plataforma;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/gestor-ia/auditorias" className="text-sm text-text-secondary hover:underline">
          ← Auditorias
        </Link>
        <h1 className="mt-2 text-2xl font-bold">
          Auditoria {plataforma} ·{" "}
          <Link href={`/clientes/${a.client.id}`} className="hover:underline">
            {a.client.nomeRazaoSocial}
          </Link>
        </h1>
        <p className="text-xs text-text-muted">
          {formatDateTime(a.criadoEm)}
          {a.periodo ? ` · período ${a.periodo}` : ""} · {a.origem} · checklist{" "}
          <Link href={`/gestor-ia/playbook/${a.skillSlug}?v=${a.skillVersao}`} className="underline">
            v{a.skillVersao}
          </Link>
        </p>
      </div>

      <section className="card flex flex-wrap items-center gap-x-10 gap-y-4 p-6">
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Nota geral</p>
          <p className="text-5xl font-bold tabular-nums text-text-primary">{nota == null ? "—" : nota.toLocaleString("pt-BR")}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <FaixaBadge nota={nota} />
            <Delta atual={nota} anterior={num(anterior?.notaGeral)} />
          </div>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Cobertura de evidência</p>
          <p className="text-3xl font-semibold tabular-nums">{Number(a.cobertura).toLocaleString("pt-BR")}%</p>
          <p className="text-sm text-text-secondary">{STATUS_LABEL[a.status] ?? a.status}</p>
        </div>
        <div className="text-sm text-text-secondary">
          <p>
            <strong className="text-text-primary">{reprovados.length}</strong> reprovado(s) ·{" "}
            <strong className="text-text-primary">{aprovados.length}</strong> aprovado(s)
          </p>
          <p>
            <strong className="text-text-primary">{pendentes.length}</strong> sem evidência ·{" "}
            {controles.filter((c) => c.estado === "na").length} não se aplica
          </p>
          {anterior && (
            <Link href={`/gestor-ia/auditorias/${anterior.id}`} className="text-xs underline">
              Auditoria anterior ({formatDate(anterior.criadoEm)})
            </Link>
          )}
        </div>
        {a.status === "SEM_NOTA" && (
          <p className="w-full text-sm text-status-warning">
            Menos de 60% dos itens tiveram evidência: o método não dá nota geral. Complete as evidências pendentes.
          </p>
        )}
      </section>

      {a.resumo && (
        <section className="card p-5">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">Resumo</h2>
          <p className="whitespace-pre-wrap text-sm">{a.resumo}</p>
        </section>
      )}

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">Nota por pilar</h2>
        <ul className="space-y-3">
          {pilares.map((p) => (
            <li key={p.key} className="grid grid-cols-1 gap-1 sm:grid-cols-[14rem_minmax(0,1fr)_10rem] sm:items-center sm:gap-4">
              <div className="text-sm">
                <span className="font-medium">{p.nome}</span> <span className="text-xs text-text-muted">peso {p.peso}</span>
              </div>
              <BarraNota valor={p.nota} rotulo={p.nome} />
              <div className="text-xs text-text-muted">
                {p.cobertura == null ? "não se aplica" : `cobertura ${p.cobertura.toLocaleString("pt-BR")}%`} · ✓{p.aprovados} ✗{p.reprovados} ?{p.semEvidencia}
                <div>
                  <Delta atual={p.nota} anterior={pilaresAnt.get(p.key)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Prioridades (impacto ÷ esforço)</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {([1, 2, 3, 4] as const).map((q) => {
            const lista = reprovados.filter((c) => c.quadrante === q).sort((x, y) => (y.indice ?? 0) - (x.indice ?? 0));
            return (
              <div key={q} className="card p-4">
                <h3 className="text-sm font-semibold">
                  {QUADRANTES[q]} <span className="font-normal text-text-muted">({lista.length})</span>
                </h3>
                <p className="mb-2 text-xs text-text-muted">
                  {q === 1 ? "Impacto alto, esforço baixo" : q === 2 ? "Impacto alto, esforço maior" : q === 3 ? "Impacto médio, esforço baixo" : "O resto"}
                </p>
                {lista.length === 0 ? (
                  <p className="text-sm text-text-muted">Nada aqui.</p>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {lista.map((c) => (
                      <ItemControle key={c.id} c={c} />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {a.sugestoes.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">Sugestões criadas no Gestor IA</h2>
          <ul className="space-y-1 text-sm">
            {a.sugestoes.map((s) => (
              <li key={s.id}>
                <span className="text-text-primary">{s.titulo.replace(/^\[Auditoria\]\s*/, "")}</span>{" "}
                <span className="text-xs text-text-muted">
                  · {s.aplicadaEm ? "aplicada" : s.status === "PENDENTE" ? "pendente" : s.status === "FEITA" ? "feita" : s.status === "DESCARTADA" ? "descartada" : s.status.toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
          <Link href="/gestor-ia" className="mt-2 inline-block text-sm text-accent-primary underline">
            Abrir sugestões
          </Link>
        </section>
      )}

      {pendentes.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-text-secondary">
            Evidências pendentes ({pendentes.length})
          </h2>
          <p className="mb-2 text-xs text-text-muted">Não entram na nota, mas reduzem a cobertura. Itens críticos primeiro.</p>
          <ul className="divide-y divide-border-subtle">
            {pendentes.map((c) => (
              <ItemControle key={c.id} c={c} mostrarCorrecao={false} />
            ))}
          </ul>
        </section>
      )}

      <details className="card p-5">
        <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wide text-text-secondary">
          Todos os itens ({controles.length})
        </summary>
        <table className="mt-3 w-full text-sm">
          <tbody className="divide-y divide-border-subtle">
            {controles.map((c) => (
              <tr key={c.id}>
                <td className="py-2 pr-3 font-mono text-xs text-text-muted">{c.id}</td>
                <td className="py-2 pr-3">
                  {c.titulo}
                  <span className="block text-xs text-text-muted">{nomePilar.get(c.pilar) ?? c.pilar}</span>
                </td>
                <td className="whitespace-nowrap py-2 text-xs">{ESTADO_LABEL[c.estado]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
