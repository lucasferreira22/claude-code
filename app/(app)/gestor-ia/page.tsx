import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { statusChaveGestor } from "@/lib/gestor-ia";
import { SugestaoCard, type SugestaoView } from "@/components/sugestao-card";
import { GestorChave } from "@/components/gestor-chave";
import { formatDateTime } from "@/lib/labels";

const ORDEM_PRIORIDADE = { ALTA: 0, MEDIA: 1, BAIXA: 2 } as const;

const selectSugestao = {
  id: true,
  clientId: true,
  clienteNome: true,
  plataforma: true,
  prioridade: true,
  categoria: true,
  titulo: true,
  detalhe: true,
  status: true,
  resolvidoEm: true,
} as const;

export default async function GestorIaPage({
  searchParams,
}: {
  searchParams: { aba?: string };
}) {
  const aba = searchParams.aba === "historico" ? "historico" : "pendentes";

  const [ultima, pendentes, historico, chave] = await Promise.all([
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
          de tráfego IA (segunda e quinta de manhã). Só sugere — nada é alterado
          nas contas.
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
      </div>

      {aba === "pendentes" ? (
        listaGrupos.length === 0 ? (
          <div className="card p-10 text-center text-text-secondary">
            {ultima
              ? "Nenhuma sugestão pendente. 🎉"
              : "Nenhuma análise recebida ainda. A primeira chega na próxima segunda ou quinta de manhã, depois que a chave abaixo estiver configurada."}
          </div>
        ) : (
          <div className="space-y-4">
            {listaGrupos.map((itens) => (
              <section key={itens[0].clientId ?? itens[0].clienteNome} className="card p-5">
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
            ))}
          </div>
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
