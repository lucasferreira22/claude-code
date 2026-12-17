import Link from "next/link";
import { arquivosDe, lerItem, listarPropostas, mudancasArquivos } from "@/lib/playbook";
import { aprovarRevalidacoesAction, resolverPropostaAction } from "@/lib/actions/playbook";
import { formatDateTime } from "@/lib/labels";
import { PlaybookDiff } from "@/components/playbook-diff";

export const dynamic = "force-dynamic";

const TIPO: Record<string, string> = {
  ALTERAR: "Alterar",
  CRIAR: "Criar item",
  ARQUIVAR: "Arquivar",
  REVALIDAR: "Confirmar que continua válido",
};

export default async function PropostasPage({ searchParams }: { searchParams: { aba?: string; msg?: string } }) {
  const resolvidas = searchParams.aba === "resolvidas";
  const propostas = await listarPropostas(resolvidas ? "RESOLVIDAS" : "PENDENTE", resolvidas ? 100 : 50);

  // Texto atual de cada item, para mostrar a diferença.
  const atuais = new Map<string, Awaited<ReturnType<typeof lerItem>>["versao"]>();
  if (!resolvidas)
    for (const p of propostas)
      if (p.item && !atuais.has(p.item.slug)) atuais.set(p.item.slug, (await lerItem(p.item.slug)).versao);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/gestor-ia/playbook" className="text-sm text-text-secondary hover:underline">
          ← Playbook
        </Link>
        <h1 className="mt-2 text-2xl font-bold">Propostas de mudança</h1>
        <p className="text-sm text-text-secondary">
          O Claude (e a reimportação do pacote) propõem atualizações com motivo e fontes.
          Nada muda no playbook até você aprovar.
        </p>
      </div>

      {searchParams.msg && <div className="card p-3 text-sm text-text-primary">{searchParams.msg}</div>}

      <div className="flex gap-2">
        <Link href="/gestor-ia/playbook/propostas" className={!resolvidas ? "btn-primary" : "btn-secondary"}>
          Pendentes
        </Link>
        <Link href="/gestor-ia/playbook/propostas?aba=resolvidas" className={resolvidas ? "btn-primary" : "btn-secondary"}>
          Resolvidas
        </Link>
      </div>

      {!resolvidas && propostas.filter((p) => p.tipo === "REVALIDAR").length > 1 && (
        <form action={aprovarRevalidacoesAction} className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span className="text-text-secondary">
            {propostas.filter((p) => p.tipo === "REVALIDAR").length} itens conferidos e sem mudança: confirmar todos renova o prazo de revisão,
            sem alterar nenhum texto.
          </span>
          <button type="submit" className="btn-secondary">
            Confirmar todos os válidos
          </button>
        </form>
      )}

      {propostas.length === 0 && (
        <div className="card p-6 text-sm text-text-secondary">
          {resolvidas ? "Nenhuma proposta resolvida ainda." : "Nenhuma proposta pendente."}
        </div>
      )}

      {propostas.map((p) => {
        const atual = p.item ? atuais.get(p.item.slug) : undefined;
        const novoItem = p.dadosItem as { slug?: string; titulo?: string } | null;
        const desatualizada = Boolean(p.item && p.baseVersao != null && p.baseVersao !== p.item.versaoAtual);
        const mudArq =
          atual && p.arquivos
            ? mudancasArquivos(
                atual.arquivos,
                Object.fromEntries(
                  Object.entries({ ...atual.arquivos, ...arquivosDe(p.arquivos) }).filter(
                    ([k]) => (p.arquivos as Record<string, unknown>)[k] !== null
                  )
                )
              )
            : [];
        return (
          <section key={p.id} className="card space-y-3 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge">{TIPO[p.tipo] ?? p.tipo}</span>
              {p.item ? (
                <Link href={`/gestor-ia/playbook/${p.item.slug}`} className="font-medium hover:underline">
                  {p.item.titulo}
                </Link>
              ) : (
                <span className="font-medium">{novoItem?.titulo ?? novoItem?.slug ?? "Item novo"}</span>
              )}
              {p.status !== "PENDENTE" && (
                <span className={p.status === "APROVADA" ? "badge-success" : "badge-danger"}>{p.status === "APROVADA" ? "Aprovada" : "Recusada"}</span>
              )}
              {desatualizada && p.status === "PENDENTE" && (
                <span className="badge-warning" title="O item mudou depois que a proposta foi feita">
                  Feita sobre a v{p.baseVersao}
                </span>
              )}
            </div>
            <p className="font-semibold text-text-primary">{p.resumo}</p>
            <p className="whitespace-pre-wrap text-sm text-text-secondary">{p.motivo}</p>
            {p.fontes.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-text-muted">
                {p.fontes.map((f, i) => (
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
            <p className="text-xs text-text-muted">
              Proposta por {p.propostoPor} em {formatDateTime(p.criadoEm)}
              {p.resolvidoEm && ` · resolvida por ${p.resolvidoPor?.nome ?? "—"} em ${formatDateTime(p.resolvidoEm)}`}
              {p.comentario && ` · “${p.comentario}”`}
            </p>

            {p.status === "PENDENTE" && (p.tipo === "ALTERAR" || p.tipo === "CRIAR") && (
              <>
                {p.conteudo != null && (
                  <PlaybookDiff antes={atual?.conteudo ?? ""} depois={p.conteudo} />
                )}
                {mudArq.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-text-secondary">
                      {mudArq.length} arquivo(s) de apoio alterado(s)
                    </summary>
                    <div className="mt-2 space-y-3">
                      {mudArq.slice(0, 20).map((a) => (
                        <div key={a.caminho}>
                          <p className="text-xs font-medium">
                            {a.caminho} ({a.estado})
                          </p>
                          <PlaybookDiff
                            antes={atual?.arquivos[a.caminho] ?? ""}
                            depois={(arquivosDe(p.arquivos)[a.caminho] as string | undefined) ?? ""}
                          />
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}

            {p.status === "PENDENTE" && (
              <form action={resolverPropostaAction} className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                <input type="hidden" name="id" value={p.id} />
                <input name="comentario" placeholder="Comentário (opcional)" className="input min-w-0 flex-1" />
                <button name="decisao" value="aprovar" className="btn-primary" type="submit">
                  Aprovar
                </button>
                <button name="decisao" value="recusar" className="btn-secondary" type="submit">
                  Recusar
                </button>
              </form>
            )}
          </section>
        );
      })}
    </div>
  );
}
