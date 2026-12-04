import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { selectSugestao, statusChaveGestor } from "@/lib/gestor-ia";
import { SugestaoCard, type SugestaoView } from "@/components/sugestao-card";
import { GestorChave } from "@/components/gestor-chave";
import { OrdemEstavel } from "@/components/ordem-estavel";
import { excluirNota } from "@/lib/actions/gestor-ia";
import { formatDateTime } from "@/lib/labels";

const ORDEM_PRIORIDADE = { ALTA: 0, MEDIA: 1, BAIXA: 2 } as const;

// O botão Aplicar (server action) pode esperar o Google concluir a alteração.
export const maxDuration = 60;

export default async function GestorIaPage({
  searchParams,
}: {
  searchParams: { aba?: string };
}) {
  const aba =
    searchParams.aba === "historico" || searchParams.aba === "notas"
      ? searchParams.aba
      : "pendentes";

  const [ultima, pendentes, historico, chave, notas] = await Promise.all([
    prisma.gestorAnalise.findFirst({
      orderBy: { rodadaEm: "desc" },
      include: { _count: { select: { sugestoes: true } } },
    }),
    prisma.gestorSugestao.findMany({
      where: { status: "PENDENTE" },
      select: selectSugestao,
    }),
    aba === "historico"
      ? prisma.gestorSugestao.findMany({
          where: { status: { in: ["FEITA", "DESCARTADA"] } },
          orderBy: { resolvidoEm: "desc" },
          take: 100,
          select: selectSugestao,
        })
      : Promise.resolve([]),
    statusChaveGestor(),
    aba === "notas"
      ? prisma.gestorNota.findMany({
          orderBy: { criadoEm: "desc" },
          take: 300,
          select: {
            id: true,
            texto: true,
            geral: true,
            criadoEm: true,
            autor: { select: { nome: true } },
            sugestao: {
              select: { titulo: true, clienteNome: true, clientId: true, plataforma: true },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  // Pendentes agrupadas por cliente; clientes com sugestão ALTA primeiro.
  const grupos = new Map<string, SugestaoView[]>();
  for (const s of pendentes) {
    const k = s.clientId ?? `nome:${s.clienteNome}`;
    grupos.set(k, [...(grupos.get(k) ?? []), s]);
  }
  const listaGrupos = [...grupos.values()]
    .map((itens) =>
      itens.sort((a, b) => ORDEM_PRIORIDADE[a.prioridade] - ORDEM_PRIORIDADE[b.prioridade])
    )
    .sort(
      (a, b) =>
        ORDEM_PRIORIDADE[a[0].prioridade] - ORDEM_PRIORIDADE[b[0].prioridade] ||
        a[0].clienteNome.localeCompare(b[0].clienteNome)
    );
  const altas = pendentes.filter((s) => s.prioridade === "ALTA").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Gestor IA</h1>
        <p className="text-sm text-text-secondary">
          Sugestões de otimização das campanhas e criativos, enviadas pelo gestor
          de tráfego IA a cada 15 dias (dias 1 e 16). O gestor só sugere: nada muda
          nas contas sem você clicar em Aplicar e confirmar a prévia.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card p-5">
          <p className="text-xs uppercase tracking-wide text-text-muted">Pendentes</p>
          <p className="mt-1 text-2xl font-bold">{pendentes.length}</p>
        </div>
        <div className="card p-5">
          <p className="text-xs uppercase tracking-wide text-text-muted">Prioridade alta</p>
          <p className="mt-1 text-2xl font-bold text-status-error">{altas}</p>
        </div>
        <div className="card p-5">
          <p className="text-xs uppercase tracking-wide text-text-muted">Última análise</p>
          <p className="mt-1 text-lg font-semibold">
            {ultima ? formatDateTime(ultima.rodadaEm) : "—"}
          </p>
        </div>
      </div>

      {ultima?.resumo && (
        <section className="card p-5">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">
            Resumo da última análise
          </h2>
          <p className="whitespace-pre-wrap text-sm text-text-primary">{ultima.resumo}</p>
        </section>
      )}

      <div className="flex gap-2">
        <Link
          href="/gestor-ia"
          className={aba === "pendentes" ? "btn-primary" : "btn-secondary"}
        >
          Pendentes
        </Link>
        <Link
          href="/gestor-ia?aba=historico"
          className={aba === "historico" ? "btn-primary" : "btn-secondary"}
        >
          Histórico
        </Link>
        <Link
          href="/gestor-ia?aba=notas"
          className={aba === "notas" ? "btn-primary" : "btn-secondary"}
        >
          Notas
        </Link>
      </div>

      {aba === "notas" ? (
        <section className="card space-y-3 p-5">
          <p className="text-sm text-text-secondary">
            Tudo o que você ensinou ao gestor IA. Ele lê estas notas antes de cada
            análise (as mais recentes valem mais). Exclua as que não valem mais.
          </p>
          {notas.length === 0 ? (
            <p className="py-6 text-center text-text-secondary">
              Nenhuma nota ainda. Use “+ Adicionar nota para o gestor IA” em qualquer
              sugestão.
            </p>
          ) : (
            <ul className="space-y-2">
              {notas.map((n) => (
                <li
                  key={n.id}
                  className="flex items-start gap-3 rounded-button border border-border-subtle p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="whitespace-pre-wrap text-sm text-text-primary">{n.texto}</p>
                    <p className="text-xs text-text-muted">
                      {n.geral ? (
                        <span className="badge badge-warning mr-1">Todos os clientes</span>
                      ) : n.sugestao.clientId ? (
                        <Link
                          href={`/clientes/${n.sugestao.clientId}`}
                          className="mr-1 font-medium text-accent-primary hover:underline"
                        >
                          {n.sugestao.clienteNome}
                        </Link>
                      ) : (
                        <span className="mr-1 font-medium">{n.sugestao.clienteNome}</span>
                      )}
                      · sobre “{n.sugestao.titulo}” · {n.autor?.nome ?? "—"} ·{" "}
                      {formatDateTime(n.criadoEm)}
                    </p>
                  </div>
                  <form action={excluirNota.bind(null, n.id)}>
                    <button type="submit" className="btn-secondary text-xs">
                      Excluir
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : aba === "pendentes" ? (
        listaGrupos.length === 0 ? (
          <div className="card p-10 text-center text-text-secondary">
            {ultima
              ? "Nenhuma sugestão pendente. 🎉"
              : "Nenhuma análise recebida ainda. A próxima chega no dia 1 ou 16, de manhã."}
          </div>
        ) : (
          <OrdemEstavel
            className="space-y-4"
            itens={listaGrupos.map((itens) => ({
              chave: itens[0].clientId ?? `nome:${itens[0].clienteNome}`,
              conteudo: (
                <section className="card p-5">
                  <h2 className="mb-3 text-base font-semibold">
                    {itens[0].clientId ? (
                      <Link
                        href={`/clientes/${itens[0].clientId}`}
                        className="text-accent-primary hover:underline"
                      >
                        {itens[0].clienteNome}
                      </Link>
                    ) : (
                      <>
                        {itens[0].clienteNome}{" "}
                        <span className="text-xs font-normal text-text-muted">
                          (não encontrado no CRM)
                        </span>
                      </>
                    )}
                  </h2>
                  <ul className="space-y-3">
                    {itens.map((s) => (
                      <SugestaoCard key={s.id} s={s} mostrarCliente={false} />
                    ))}
                  </ul>
                </section>
              ),
            }))}
          />
        )
      ) : historico.length === 0 ? (
        <div className="card p-10 text-center text-text-secondary">
          Nenhuma sugestão resolvida ainda.
        </div>
      ) : (
        <ul className="card space-y-3 p-5">
          {historico.map((s) => (
            <SugestaoCard key={s.id} s={s} />
          ))}
        </ul>
      )}

      <section className="card space-y-3 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">
          Conexão com o gestor IA
        </h2>
        <p className="text-sm text-text-secondary">
          A tarefa agendada envia as análises para este CRM usando uma chave de
          acesso. Gere a chave aqui e cadastre no formulário seguro do Claude.
        </p>
        <GestorChave geradaEm={chave.geradaEm} />
      </section>
    </div>
  );
}
