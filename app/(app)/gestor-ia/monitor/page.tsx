import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { carregarRegras, PREFIXO_ALERTA, SKILL_MONITOR } from "@/lib/monitor";
import { diaSP } from "@/lib/intervencoes";
import { reiniciarDiaAction, rodarMonitorAction } from "@/lib/actions/monitor";
import { formatDateTime } from "@/lib/labels";

export const dynamic = "force-dynamic";

const REGRA_LABEL: Record<string, string> = {
  cpa_acima_alvo: "CPA acima do alvo",
  gasto_sem_conversao: "Gasto sem conversão",
  frequencia: "Frequência alta",
  queda_ctr: "Queda de CTR",
  sem_entrega: "Parou de entregar",
  saldo_baixo: "Saldo baixo",
};

export default async function MonitorPage({ searchParams }: { searchParams: { msg?: string } }) {
  const hoje = diaSP(new Date());
  const [exec, alertas, { regras, versao }] = await Promise.all([
    prisma.monitorExecucao.findFirst({ orderBy: { dia: "desc" } }),
    prisma.gestorSugestao.findMany({
      where: { status: "PENDENTE", controleId: { startsWith: PREFIXO_ALERTA } },
      orderBy: [{ prioridade: "asc" }, { criadoEm: "desc" }],
      select: { id: true, clientId: true, clienteNome: true, prioridade: true, titulo: true, detalhe: true, controleId: true, criadoEm: true },
    }),
    carregarRegras(),
  ]);
  const erros = (exec?.erros as { cliente: string; erro: string }[] | null) ?? [];
  const p1 = alertas.filter((a) => a.prioridade === "ALTA");
  const p2 = alertas.filter((a) => a.prioridade !== "ALTA");
  const regraDe = (c: string | null) => c?.split(":")[1] ?? "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Monitor diário</h1>
          <p className="max-w-3xl text-sm text-text-secondary">
            Todo dia às 9h o CRM lê as contas de cada cliente ativo no NoBreakAds (últimos 3 dias contra os 7 anteriores) e
            aplica as regras da skill do <Link href={`/gestor-ia/playbook/${SKILL_MONITOR}`} className="underline">playbook</Link>
            {versao ? ` (v${versao})` : ""}, com os limites calibrados de cada conta. Alerta que se repete é atualizado; o que
            normalizou sai sozinho.
          </p>
        </div>
        <div className="flex gap-2">
          <form action={exec?.dia === hoje && exec.concluidoEm ? reiniciarDiaAction : rodarMonitorAction}>
            <button className="btn-secondary" type="submit">
              {exec?.dia === hoje && exec.concluidoEm ? "Rodar de novo" : "Rodar agora"}
            </button>
          </form>
        </div>
      </div>

      {searchParams.msg && <div className="card p-3 text-sm">{searchParams.msg}</div>}

      <section className="card grid gap-4 p-5 text-sm sm:grid-cols-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Última rodada</p>
          <p className="font-semibold">{exec ? `${exec.dia.split("-").reverse().join("/")}${exec.concluidoEm ? "" : " (em andamento)"}` : "Nunca rodou"}</p>
          {exec?.concluidoEm && <p className="text-xs text-text-muted">terminou {formatDateTime(exec.concluidoEm)}</p>}
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Clientes lidos</p>
          <p className="font-semibold tabular-nums">{exec ? `${exec.processados} de ${exec.clientes}` : "—"}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Alertas ativos</p>
          <p className="font-semibold tabular-nums">
            {alertas.length} <span className="text-xs font-normal text-text-muted">({p1.length} crítico(s))</span>
          </p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">Calibrações na rodada</p>
          <p className="font-semibold tabular-nums">{exec?.calibrados ?? 0}</p>
        </div>
        {erros.length > 0 && (
          <details className="sm:col-span-4">
            <summary className="cursor-pointer text-status-warning">{erros.length} erro(s) na rodada</summary>
            <ul className="mt-2 space-y-1 text-xs text-text-secondary">
              {erros.map((e, i) => (
                <li key={i}>
                  <strong>{e.cliente}:</strong> {e.erro}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {([
        ["Críticos (P1)", p1, "badge-danger"],
        ["Atenção (P2)", p2, "badge-warning"],
      ] as const).map(([titulo, lista, badge]) => (
        <section key={titulo} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">
            {titulo} ({lista.length})
          </h2>
          {lista.length === 0 ? (
            <div className="card p-4 text-sm text-text-muted">Nenhum.</div>
          ) : (
            lista.map((a) => (
              <article key={a.id} className="card space-y-1 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={badge}>{REGRA_LABEL[regraDe(a.controleId)] ?? "Alerta"}</span>
                  {a.clientId ? (
                    <Link href={`/clientes/${a.clientId}`} className="text-sm font-medium hover:underline">
                      {a.clienteNome}
                    </Link>
                  ) : (
                    <span className="text-sm font-medium">{a.clienteNome}</span>
                  )}
                </div>
                <p className="text-sm text-text-primary">{a.titulo.replace(/^\[Monitor\]\s*/, "")}</p>
                <p className="whitespace-pre-wrap text-xs text-text-secondary">{a.detalhe}</p>
              </article>
            ))
          )}
        </section>
      ))}

      <section className="card p-5 text-sm">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">Regras em uso (padrão da skill)</h2>
        <ul className="grid gap-1 text-text-secondary sm:grid-cols-2">
          <li>CPA acima do alvo: atenção +{regras.cpa_acima_alvo.limiar_pct}%, crítico +{regras.cpa_acima_alvo.critico_pct}% (gasto ≥ {regras.cpa_acima_alvo.min_gasto_multiplo_cpa}× o CPA)</li>
          <li>Gasto sem conversão: {regras.gasto_sem_conversao.multiplo_atencao}× / {regras.gasto_sem_conversao.multiplo_critico}× o CPA (sem alvo: R$ {regras.gasto_sem_conversao.gasto_minimo_sem_alvo})</li>
          <li>Frequência: atenção {regras.frequencia.atencao}, crítico {regras.frequencia.critico}</li>
          <li>Queda de CTR: atenção −{regras.queda_ctr.limiar_pct}%, crítico −{regras.queda_ctr.critico_pct}%</li>
          <li>Saldo: atenção ≤ {regras.saldo_baixo.dias_atencao} dias, crítico ≤ {regras.saldo_baixo.dias_critico} dia</li>
          <li>Parou de entregar: gastava ≥ R$ {regras.sem_entrega.min_gasto_medio_baseline}/dia e ontem não gastou</li>
        </ul>
        <p className="mt-2 text-xs text-text-muted">
          Cada cliente tem os próprios limites (calibrados pelo histórico ou ajustados à mão) na ficha do cliente. Reprovação,
          pixel parado e pagamento ainda não têm fonte de dados no NoBreakAds e ficam de fora.
        </p>
      </section>
    </div>
  );
}
