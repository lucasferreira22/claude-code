import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { janelas, MIN_RESULTADOS, placar, rotuloRecomendacao, VEREDITO_LABEL, type Leitura, type Escopo } from "@/lib/intervencoes";
import { lerAgoraAction } from "@/lib/actions/intervencoes";
import { formatDate } from "@/lib/labels";

export const dynamic = "force-dynamic";

const BADGE: Record<string, string> = {
  MELHOROU: "badge-success",
  PIOROU: "badge-danger",
  ESTAVEL: "badge",
  INCONCLUSIVO: "badge-warning",
};
const ICONE: Record<string, string> = { MELHOROU: "▲", PIOROU: "▼", ESTAVEL: "=", INCONCLUSIVO: "?" };

function Veredito({ v }: { v: string | null | undefined }) {
  if (!v) return <span className="badge">Aguardando</span>;
  return (
    <span className={BADGE[v] ?? "badge"}>
      <span aria-hidden className="mr-1">{ICONE[v]}</span>
      {VEREDITO_LABEL[v] ?? v}
    </span>
  );
}

const brl = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2 });
const ESCOPO_LABEL: Record<string, string> = { adset: "conjunto do anúncio", campaign: "campanha", ad_group: "grupo de anúncios", conta: "conta inteira" };

export default async function ResultadosPage({ searchParams }: { searchParams: { msg?: string } }) {
  const [tabela, lista] = await Promise.all([
    placar(),
    prisma.intervencao.findMany({
      orderBy: { aplicadaEm: "desc" },
      take: 100,
      include: { sugestao: { select: { titulo: true, clienteNome: true, clientId: true } } },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Resultados das ações</h1>
          <p className="max-w-3xl text-sm text-text-secondary">
            Toda ação aplicada pelo CRM é relida <strong>3 e 7 dias depois</strong>: a janela fechada depois da mudança contra uma
            janela igual antes, no conjunto ou campanha onde o efeito aparece. Veredito com no mínimo {MIN_RESULTADOS} resultados
            em cada janela; abaixo disso fica inconclusivo. É correlação, não prova. O Gestor IA lê este placar antes de cada análise.
          </p>
        </div>
        <form action={lerAgoraAction}>
          <button className="btn-secondary" type="submit">
            Ler agora
          </button>
        </form>
      </div>

      {searchParams.msg && <div className="card p-3 text-sm">{searchParams.msg}</div>}

      <section className="card overflow-x-auto">
        <h2 className="border-b border-border-subtle px-5 py-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">
          Placar por tipo de recomendação (D+7)
        </h2>
        {tabela.length === 0 ? (
          <p className="px-5 py-4 text-sm text-text-muted">Ainda não há leituras de 7 dias concluídas.</p>
        ) : (
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-5 py-2">Recomendação</th>
                <th className="px-3 py-2 text-right">Melhorou</th>
                <th className="px-3 py-2 text-right">Estável</th>
                <th className="px-3 py-2 text-right">Piorou</th>
                <th className="px-3 py-2 text-right">Inconclusivo</th>
                <th className="px-5 py-2 text-right">Acerto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle tabular-nums">
              {tabela.map((g) => (
                <tr key={g.chave}>
                  <td className="px-5 py-2">{g.recomendacao}</td>
                  <td className="px-3 py-2 text-right">{g.MELHOROU}</td>
                  <td className="px-3 py-2 text-right">{g.ESTAVEL}</td>
                  <td className="px-3 py-2 text-right">{g.PIOROU}</td>
                  <td className="px-3 py-2 text-right text-text-muted">{g.INCONCLUSIVO}</td>
                  <td className="px-5 py-2 text-right font-medium" title="Melhorou ÷ leituras conclusivas">
                    {g.taxaAcerto == null ? "—" : `${g.taxaAcerto}% de ${g.conclusivas}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Ações aplicadas ({lista.length})</h2>
        {lista.length === 0 && (
          <div className="card p-5 text-sm text-text-muted">Nenhuma ação aplicada pelo CRM ainda (botão Aplicar das sugestões).</div>
        )}
        {lista.map((i) => {
          const d3 = i.d3 as Leitura | null;
          const d7 = i.d7 as Leitura | null;
          const esc = i.escopo as Escopo | null;
          const ultima = d7 ?? d3;
          return (
            <article key={i.id} className="card space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Veredito v={i.veredito ?? (d3 ? null : null)} />
                <span className="text-sm font-medium text-text-primary">{i.sugestao.titulo}</span>
              </div>
              <p className="text-xs text-text-muted">
                {i.sugestao.clientId ? (
                  <Link href={`/clientes/${i.sugestao.clientId}`} className="hover:underline">
                    {i.sugestao.clienteNome}
                  </Link>
                ) : (
                  i.sugestao.clienteNome
                )}{" "}
                · {rotuloRecomendacao(i.tipoAcao, i.nivel, i.plataforma)} · aplicada em {formatDate(i.aplicadaEm)}
                {esc ? ` · medido no(a) ${ESCOPO_LABEL[esc.nivel] ?? esc.nivel}` : ""}
              </p>
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                {([
                  ["D+3", d3, 3],
                  ["D+7", d7, 7],
                ] as const).map(([rot, l, dias]) => (
                  <div key={rot} className="rounded-button bg-surface-elevated p-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{rot}</span>
                      {l ? <Veredito v={l.veredito} /> : <span className="text-xs text-text-muted">lê a partir de {formatDate(janelas(i.aplicadaEm, dias).prontaEm + "T12:00:00")}</span>}
                    </div>
                    {l && (
                      <>
                        <p className="mt-1 text-xs tabular-nums text-text-secondary">
                          Antes: {brl(l.antes.m.gasto)} · {l.antes.m.resultados ?? 0} result. · CPR {brl(l.antes.m.custoPorResultado)}
                          <br />
                          Depois: {brl(l.depois.m.gasto)} · {l.depois.m.resultados ?? 0} result. · CPR {brl(l.depois.m.custoPorResultado)}
                        </p>
                        <p className="mt-1 text-xs text-text-muted">{l.motivo}</p>
                      </>
                    )}
                  </div>
                ))}
              </div>
              {i.status === "ERRO" && <p className="text-xs text-status-error">Não foi possível ler: {i.erro}</p>}
              {i.status === "AGUARDANDO" && i.erro && <p className="text-xs text-status-warning">Última tentativa falhou: {i.erro}</p>}
              {!ultima && !i.erro && <p className="text-xs text-text-muted">Aguardando a primeira janela fechar.</p>}
            </article>
          );
        })}
      </section>
    </div>
  );
}
