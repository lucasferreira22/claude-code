import Link from "next/link";
import { listarItens, listarPropostas, TIPOS_ITEM, REVISAR_DIAS } from "@/lib/playbook";
import { formatDate, formatDateTime } from "@/lib/labels";
import { ultimasRevisoes } from "@/lib/revisao-playbook";
import { CATEGORIA_LABEL, TIPO_LABEL } from "@/components/playbook-diff";

export const dynamic = "force-dynamic";

export default async function PlaybookPage({
  searchParams,
}: {
  searchParams: { tipo?: string; q?: string; arquivados?: string };
}) {
  const tipo = (TIPOS_ITEM as readonly string[]).includes(searchParams.tipo ?? "") ? searchParams.tipo : undefined;
  const [itens, pendentes, revisoes] = await Promise.all([
    listarItens({ tipo, busca: searchParams.q || undefined, incluirInativos: searchParams.arquivados === "1" }),
    listarPropostas("PENDENTE", 200),
    ultimasRevisoes(6).catch(() => []),
  ]);
  const vencidos = itens.filter((i) => i.vencido && i.ativo).length;

  // Agrupa por origem e categoria.
  const grupos = new Map<string, typeof itens>();
  for (const i of itens) {
    const k = `${i.origem} · ${CATEGORIA_LABEL[i.categoria] ?? i.categoria}`;
    grupos.set(k, [...(grupos.get(k) ?? []), i]);
  }

  const link = (t?: string) => {
    const p = new URLSearchParams();
    if (t) p.set("tipo", t);
    if (searchParams.q) p.set("q", searchParams.q);
    const s = p.toString();
    return `/gestor-ia/playbook${s ? `?${s}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Playbook</h1>
          <p className="text-sm text-text-secondary">
            Skills, regras e rotinas que o Gestor IA e o Claude seguem. Tudo tem versão,
            motivo e fonte; o Claude propõe atualizações e você aprova. Cada item pede
            revisão a cada {REVISAR_DIAS} dias para não ficar ultrapassado.
          </p>
        </div>
        <Link href="/gestor-ia/playbook/propostas" className={pendentes.length ? "btn-primary" : "btn-secondary"}>
          Propostas{pendentes.length ? ` (${pendentes.length})` : ""}
        </Link>
      </div>

      <section className="card space-y-2 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-text-primary">Revisão mensal</h2>
          <span className="text-xs text-text-muted">Todo dia 2: novidades oficiais da Meta, Google, WhatsApp e LGPD + resultados das suas ações</span>
        </div>
        {revisoes.length === 0 ? (
          <p className="text-text-secondary">Ainda não houve revisão. A primeira roda no próximo dia 2.</p>
        ) : (
          <ul className="space-y-2">
            {revisoes.map((r) => (
              <li key={r.id}>
                <details>
                  <summary className="cursor-pointer">
                    <span className="font-medium">{r.mes}</span>{" "}
                    <span className="text-text-secondary">
                      {r.concluidaEm ? `concluída em ${formatDateTime(r.concluidaEm)}` : "em andamento"} · {r.propostas} proposta(s)
                    </span>
                  </summary>
                  {r.resumo && <p className="mt-2 whitespace-pre-wrap text-text-secondary">{r.resumo}</p>}
                  {r.fontes.length > 0 && (
                    <ul className="mt-2 list-disc pl-5 text-xs text-text-muted">
                      {r.fontes.slice(0, 20).map((f, i) => (
                        <li key={i} className="break-all">
                          {/^https?:\/\//.test(f) ? (
                            <a href={f} target="_blank" rel="noreferrer" className="underline">
                              {f}
                            </a>
                          ) : (
                            f
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      {(pendentes.length > 0 || vencidos > 0) && (
        <div className="card flex flex-wrap gap-4 p-4 text-sm">
          {pendentes.length > 0 && (
            <Link href="/gestor-ia/playbook/propostas" className="text-accent-primary underline">
              {pendentes.length} proposta(s) de mudança esperando sua decisão
            </Link>
          )}
          {vencidos > 0 && <span className="text-status-warning">{vencidos} item(ns) com revisão vencida</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Link href={link()} className={!tipo ? "btn-primary" : "btn-secondary"}>
          Todos
        </Link>
        {TIPOS_ITEM.map((t) => (
          <Link key={t} href={link(t)} className={tipo === t ? "btn-primary" : "btn-secondary"}>
            {TIPO_LABEL[t]}
          </Link>
        ))}
        <form className="ml-auto flex gap-2" action="/gestor-ia/playbook">
          {tipo && <input type="hidden" name="tipo" value={tipo} />}
          <input name="q" defaultValue={searchParams.q ?? ""} placeholder="Buscar…" className="input w-48" />
          <button className="btn-secondary" type="submit">
            Buscar
          </button>
        </form>
      </div>

      {itens.length === 0 ? (
        <div className="card p-6 text-sm text-text-secondary">
          Nenhum item{searchParams.q || tipo ? " com esse filtro" : " ainda. O pacote é importado pela integração do Gestor IA"}.
        </div>
      ) : (
        [...grupos.entries()].map(([grupo, lista]) => (
          <section key={grupo} className="card">
            <h2 className="border-b border-border-subtle px-5 py-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              {grupo} <span className="font-normal normal-case text-text-muted">({lista.length})</span>
            </h2>
            <ul className="divide-y divide-border-subtle">
              {lista.map((i) => (
                <li key={i.id}>
                  <Link href={`/gestor-ia/playbook/${i.slug}`} className="block px-5 py-3 hover:bg-surface-elevated">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-text-primary">{i.titulo}</span>
                      <span className="badge">{TIPO_LABEL[i.tipo] ?? i.tipo}</span>
                      <span className="badge">v{i.versao}</span>
                      {!i.ativo && <span className="badge">Arquivado</span>}
                      {i.vencido && i.ativo && <span className="badge-warning">Revisar</span>}
                      {i.propostasPendentes > 0 && <span className="badge-success">{i.propostasPendentes} proposta(s)</span>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-text-secondary">{i.descricao}</p>
                    <p className="mt-1 text-xs text-text-muted">
                      Conferido em {formatDate(i.verificadoEm)}
                      {i.revisarEm ? ` · revisar até ${formatDate(i.revisarEm)}` : ""}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <p className="text-xs text-text-muted">
        <Link href={searchParams.arquivados === "1" ? link(tipo) : `${link(tipo)}${link(tipo).includes("?") ? "&" : "?"}arquivados=1`} className="underline">
          {searchParams.arquivados === "1" ? "Esconder arquivados" : "Mostrar arquivados"}
        </Link>
      </p>
    </div>
  );
}
