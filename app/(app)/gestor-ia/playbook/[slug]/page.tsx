import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { ErroPlaybook, historico, lerItem, mudancasArquivos } from "@/lib/playbook";
import {
  alternarAtivoAction,
  marcarRevisadoAction,
  restaurarVersaoAction,
  salvarEdicaoAction,
} from "@/lib/actions/playbook";
import { formatDate, formatDateTime } from "@/lib/labels";
import { CATEGORIA_LABEL, PlaybookDiff, TIPO_LABEL } from "@/components/playbook-diff";

export const dynamic = "force-dynamic";

export default async function PlaybookItemPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { v?: string; arquivo?: string; editar?: string; diff?: string; ok?: string; erro?: string };
}) {
  const slug = decodeURIComponent(params.slug);
  const pedida = searchParams.v ? Number(searchParams.v) : undefined;
  let dados;
  try {
    dados = await lerItem(slug, pedida);
  } catch (e) {
    if (e instanceof ErroPlaybook) notFound();
    throw e;
  }
  const { item, versao } = dados;
  const [versoes, pendentes] = await Promise.all([
    historico(item.id),
    prisma.playbookProposta.count({ where: { itemId: item.id, status: "PENDENTE" } }),
  ]);
  const ehAtual = versao.numero === item.versaoAtual;
  const arquivo = searchParams.arquivo && searchParams.arquivo in versao.arquivos ? searchParams.arquivo : null;
  const textoAberto = arquivo ? versao.arquivos[arquivo] : versao.conteudo;
  const editando = searchParams.editar === "1" && ehAtual;
  const nomesArquivos = Object.keys(versao.arquivos).sort();

  // Comparação com a versão anterior (?diff=N compara N-1 → N).
  const diffN = searchParams.diff ? Number(searchParams.diff) : null;
  let comparacao: { antes: string; depois: string; arquivos: ReturnType<typeof mudancasArquivos>; n: number } | null = null;
  if (diffN && diffN > 1) {
    const [a, b] = await Promise.all([lerItem(slug, diffN - 1).catch(() => null), lerItem(slug, diffN).catch(() => null)]);
    if (a && b)
      comparacao = {
        antes: a.versao.conteudo,
        depois: b.versao.conteudo,
        arquivos: mudancasArquivos(a.versao.arquivos, b.versao.arquivos),
        n: diffN,
      };
  }

  const base = `/gestor-ia/playbook/${slug}`;
  const comV = (extra: Record<string, string>) => {
    const p = new URLSearchParams(extra);
    if (!ehAtual) p.set("v", String(versao.numero));
    const s = p.toString();
    return `${base}${s ? `?${s}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <Link href="/gestor-ia/playbook" className="text-sm text-text-secondary hover:underline">
          ← Playbook
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{item.titulo}</h1>
          <span className="badge">{TIPO_LABEL[item.tipo] ?? item.tipo}</span>
          <span className="badge">{CATEGORIA_LABEL[item.categoria] ?? item.categoria}</span>
          {!item.ativo && <span className="badge">Arquivado</span>}
          {item.vencido && item.ativo && <span className="badge-warning">Revisão vencida</span>}
        </div>
        <p className="mt-1 text-sm text-text-secondary">{item.descricao}</p>
        <p className="mt-1 text-xs text-text-muted">
          {item.origem} · <code>{item.slug}</code> · versão atual {item.versaoAtual} · conferido em{" "}
          {formatDate(item.verificadoEm)}
          {item.revisarEm ? ` · revisar até ${formatDate(item.revisarEm)}` : ""}
        </p>
      </div>

      {searchParams.ok && <div className="card border-status-success p-3 text-sm text-status-success">Salvo.</div>}
      {searchParams.erro && <div className="card border-status-error p-3 text-sm text-status-error">{searchParams.erro}</div>}
      {pendentes > 0 && (
        <Link href="/gestor-ia/playbook/propostas" className="card block p-3 text-sm text-accent-primary underline">
          {pendentes} proposta(s) de mudança para este item esperando sua decisão
        </Link>
      )}

      <div className="flex flex-wrap gap-2">
        {ehAtual && !editando && (
          <Link href={`${base}?editar=1${arquivo ? `&arquivo=${encodeURIComponent(arquivo)}` : ""}`} className="btn-primary">
            Editar {arquivo ? "arquivo" : "texto"}
          </Link>
        )}
        {ehAtual && (
          <form action={marcarRevisadoAction}>
            <input type="hidden" name="slug" value={item.slug} />
            <button className="btn-secondary" type="submit" title="Conferi e continua válido">
              Marcar como revisado
            </button>
          </form>
        )}
        {!ehAtual && (
          <form action={restaurarVersaoAction}>
            <input type="hidden" name="slug" value={item.slug} />
            <input type="hidden" name="numero" value={versao.numero} />
            <button className="btn-primary" type="submit">
              Restaurar a versão {versao.numero}
            </button>
          </form>
        )}
        <form action={alternarAtivoAction}>
          <input type="hidden" name="slug" value={item.slug} />
          <button className="btn-secondary" type="submit">
            {item.ativo ? "Arquivar" : "Reativar"}
          </button>
        </form>
      </div>

      {!ehAtual && (
        <div className="card border-status-warning p-3 text-sm text-status-warning">
          Você está vendo a versão {versao.numero} (antiga).{" "}
          <Link href={base} className="underline">
            Ver a atual
          </Link>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <section className="card min-w-0 space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">
              {arquivo ? arquivo : "Texto principal"}
            </h2>
            {arquivo && (
              <Link href={comV({})} className="text-sm text-accent-primary underline">
                Voltar ao texto principal
              </Link>
            )}
          </div>
          {editando ? (
            <form action={salvarEdicaoAction} className="space-y-3">
              <input type="hidden" name="slug" value={item.slug} />
              <input type="hidden" name="caminho" value={arquivo ?? ""} />
              <textarea
                name="texto"
                defaultValue={textoAberto}
                className="input h-[32rem] w-full font-mono text-xs"
                spellCheck={false}
              />
              <input name="motivo" required placeholder="Motivo da mudança (obrigatório)" className="input w-full" />
              <textarea
                name="fontes"
                placeholder="Fontes, uma por linha (links oficiais com data, caso de cliente…)"
                className="input h-20 w-full text-sm"
              />
              <div className="flex gap-2">
                <button className="btn-primary" type="submit">
                  Salvar nova versão
                </button>
                <Link href={arquivo ? `${base}?arquivo=${encodeURIComponent(arquivo)}` : base} className="btn-secondary">
                  Cancelar
                </Link>
              </div>
            </form>
          ) : (
            <pre className="max-h-[40rem] overflow-auto whitespace-pre-wrap break-words rounded-button bg-surface-elevated p-4 font-mono text-xs leading-5 text-text-primary">
              {textoAberto}
            </pre>
          )}
        </section>

        <aside className="min-w-0 space-y-6">
          <section className="card p-4">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Arquivos de apoio ({nomesArquivos.length})
            </h2>
            {nomesArquivos.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhum.</p>
            ) : (
              <ul className="max-h-80 space-y-1 overflow-auto text-sm">
                {nomesArquivos.map((n) => (
                  <li key={n}>
                    <Link
                      href={comV({ arquivo: n })}
                      className={`block truncate hover:underline ${n === arquivo ? "font-semibold text-accent-primary" : "text-text-secondary"}`}
                      title={n}
                    >
                      {n}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">Versões</h2>
            <ul className="max-h-96 space-y-3 overflow-auto text-sm">
              {versoes.map((v) => (
                <li key={v.id} className={v.numero === versao.numero ? "font-medium" : ""}>
                  <div className="flex items-center gap-2">
                    <Link href={v.numero === item.versaoAtual ? base : `${base}?v=${v.numero}`} className="hover:underline">
                      v{v.numero}
                    </Link>
                    <span className="text-xs text-text-muted">{formatDateTime(v.criadoEm)}</span>
                    {v.numero > 1 && (
                      <Link href={`${base}?diff=${v.numero}${!ehAtual ? `&v=${versao.numero}` : ""}`} className="ml-auto text-xs text-accent-primary underline">
                        o que mudou
                      </Link>
                    )}
                  </div>
                  <p className="text-xs text-text-secondary">
                    {v.autor}: {v.motivo ?? "—"}
                  </p>
                  {v.fontes.length > 0 && (
                    <ul className="text-xs text-text-muted">
                      {v.fontes.map((f, i) => (
                        <li key={i} className="truncate" title={f}>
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
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      {comparacao && (
        <section className="card space-y-3 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">
            O que mudou da versão {comparacao.n - 1} para a {comparacao.n}
          </h2>
          <PlaybookDiff antes={comparacao.antes} depois={comparacao.depois} />
          {comparacao.arquivos.length > 0 && (
            <ul className="text-sm text-text-secondary">
              {comparacao.arquivos.map((a) => (
                <li key={a.caminho}>
                  {a.estado === "novo" ? "＋" : a.estado === "removido" ? "－" : "✎"} {a.caminho} ({a.estado})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
