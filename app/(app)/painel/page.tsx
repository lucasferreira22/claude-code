import Link from "next/link";
import { prisma } from "@/lib/prisma";
import {
  summarize,
  proximosVencimentos,
  renovacoesVencidas,
  type FinanceClient,
} from "@/lib/finance";
import {
  faturamentoAvulsasDoMes,
  faturamentoAvulsasPorTipo,
  contagemPorCategoria,
  custoAvulsasDoMes,
  venceEm,
  diaVencimentoDe,
  competenciaDe,
  mesesEntre,
} from "@/lib/custom-charges";
import { getTarefasOperacional, todoistConfigurado } from "@/lib/todoist";
import {
  CATEGORIA_LABELS,
  CATEGORIA_ORDER,
  STAGE_DEFAULT_COLOR,
  formatCurrency,
  formatDate,
  currentCompetencia,
  formatCompetencia,
} from "@/lib/labels";

// Seleção padrão dos campos usados nos cálculos financeiros.
const financeSelect = {
  id: true,
  nomeRazaoSocial: true,
  categoria: true,
  stageId: true,
  stage: { select: { contaComoAtivo: true } },
  tipoRelacao: true,
  valorMensal: true,
  custoMensal: true,
  diaVencimento: true,
  dataRenovacao: true,
  valorRenovacao: true,
} as const;

// -------------------------------------------------------------------
// Componente: Stat Card com sparkline conceitual
// -------------------------------------------------------------------
function StatCard({
  label,
  value,
  hint,
  accent,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="card relative overflow-hidden p-5">
      {/* SVG conceitual: linha de tendência sutil no fundo */}
      <svg
        className="absolute bottom-0 right-0 h-16 w-32 opacity-[0.06]"
        viewBox="0 0 128 64"
        fill="none"
        preserveAspectRatio="none"
      >
        <path
          d="M0 56 C20 48, 32 52, 44 40 S64 20, 80 28 S100 16, 128 8"
          stroke="currentColor"
          strokeWidth="3"
          className="text-accent-primary"
        />
      </svg>
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs uppercase tracking-wide text-text-muted">{label}</p>
          <p
            className={`sensivel mt-1.5 text-2xl font-bold nums ${accent ?? "text-text-primary"}`}
          >
            {value}
          </p>
          {hint && <p className="mt-1 text-xs text-text-muted">{hint}</p>}
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-accent-subtle text-accent-primary">
          {icon}
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------
// Componente: SVG Donut Chart (status pipeline)
// -------------------------------------------------------------------
function DonutChart({ data }: { data: { label: string; value: number; color: string }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-sm text-text-muted">
        Sem dados
      </div>
    );
  }

  const radius = 60;
  const stroke = 16;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <div className="flex items-center gap-6">
      <div className="relative shrink-0">
        <svg width="160" height="160" viewBox="0 0 160 160">
          {/* Track de fundo */}
          <circle
            cx="80" cy="80" r={radius}
            fill="none"
            stroke="var(--border-default)"
            strokeWidth={stroke}
          />
          {/* Segmentos */}
          {data.map((d) => {
            const pct = d.value / total;
            const dashLength = pct * circumference;
            const dashOffset = -cumulativeOffset * circumference;
            cumulativeOffset += pct;
            return (
              <circle
                key={d.label}
                cx="80" cy="80" r={radius}
                fill="none"
                stroke={d.color}
                strokeWidth={stroke}
                strokeDasharray={`${dashLength} ${circumference - dashLength}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="round"
                transform="rotate(-90 80 80)"
                style={{ transition: "stroke-dasharray 0.6s ease" }}
              />
            );
          })}
          {/* Número central */}
          <text x="80" y="76" textAnchor="middle" className="fill-text-primary text-2xl font-bold" style={{ fontFamily: "'Inter', sans-serif", fontSize: "28px", fontWeight: 700 }}>
            {total}
          </text>
          <text x="80" y="96" textAnchor="middle" className="fill-text-muted" style={{ fontFamily: "'Inter', sans-serif", fontSize: "11px" }}>
            clientes
          </text>
        </svg>
      </div>

      {/* Legenda */}
      <ul className="space-y-1.5 text-sm">
        {data.map((d) => (
          <li key={d.label} className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
              style={{ backgroundColor: d.color }}
            />
            <span className="text-text-secondary">{d.label}</span>
            <span className="ml-auto nums font-medium text-text-primary">{d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// -------------------------------------------------------------------
// Componente: Barra horizontal de categoria
// -------------------------------------------------------------------
function HorizontalBars({ data }: { data: { label: string; count: number; revenue: number }[] }) {
  const maxCount = Math.max(...data.map((d) => d.count), 1);

  return (
    <div className="space-y-3">
      {data.map((d) => {
        const pct = (d.count / maxCount) * 100;
        return (
          <div key={d.label}>
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="text-text-secondary">{d.label}</span>
              <span className="nums font-medium text-text-primary">{d.count}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
              <div
                className="h-full rounded-full bg-accent-primary transition-all duration-700"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="mt-0.5 text-right text-xs nums text-text-muted sensivel">
              {formatCurrency(d.revenue)}/mês
            </p>
          </div>
        );
      })}
    </div>
  );
}

// -------------------------------------------------------------------
// Página principal: Painel / Dashboard
// -------------------------------------------------------------------
export default async function PainelPage() {
  const competencia = currentCompetencia();

  const [rows, pagamentos, avulsas, stages] = await Promise.all([
    prisma.client.findMany({ select: financeSelect }),
    prisma.payment.findMany({
      where: { competencia },
      select: {
        clientId: true,
        valor: true,
        valorPago: true,
        status: true,
      },
    }),
    prisma.customCharge.findMany({
      where: { ativo: true },
      select: {
        clientId: true,
        valor: true,
        custo: true,
        tipo: true,
        recorrencia: true,
        primeiroVencimento: true,
        ativo: true,
      },
    }),
    prisma.pipelineStage.findMany({
      orderBy: { ordem: "asc" },
      select: { id: true, nome: true, cor: true },
    }),
  ]);

  // Achata contaComoAtivo (vem aninhado em stage) para o formato do finance.
  const clients: FinanceClient[] = rows.map((r) => ({
    ...r,
    contaComoAtivo: r.stage?.contaComoAtivo ?? false,
  }));

  // Quanto foi lançado para cada cliente neste mês (conta mesmo que o cliente
  // tenha sido pausado depois).
  const cobrancasPorCliente = new Map(
    pagamentos.map((p) => [p.clientId, Number(p.valor)])
  );
  const resumo = summarize(clients, cobrancasPorCliente);
  // Cobranças avulsas do mês entram no faturamento (valor cheio).
  const avulsasMes = faturamentoAvulsasDoMes(avulsas, competencia);
  const faturamentoMensal = resumo.faturamentoMensal + avulsasMes;
  const custoMensal = resumo.custoMensal + custoAvulsasDoMes(avulsas, competencia);
  const lucro = faturamentoMensal - custoMensal;
  const vencimentos = proximosVencimentos(clients, 14);

  // Pagamentos em atraso de TODAS as categorias: cobranças recorrentes mensais
  // + cobranças avulsas (todas as abas) que já venceram e não foram pagas.
  type Atraso = {
    key: string;
    clienteId: string;
    clienteNome: string;
    valor: number;
    competencia: string;
    label: string;
    dia: number | null;
  };

  const [atrasadosRows, chargesAtraso] = await Promise.all([
    prisma.payment.findMany({
      where: { status: "PENDENTE", competencia: { lte: competencia } },
      select: {
        id: true,
        valor: true,
        valorPago: true,
        competencia: true,
        client: {
          select: { id: true, nomeRazaoSocial: true, diaVencimento: true },
        },
      },
    }),
    prisma.customCharge.findMany({
      where: { ativo: true },
      select: {
        id: true,
        valor: true,
        tipo: true,
        recorrencia: true,
        primeiroVencimento: true,
        descricao: true,
        ativo: true,
        category: { select: { nome: true } },
        client: { select: { id: true, nomeRazaoSocial: true } },
        pagamentos: {
          select: { competencia: true, status: true, valorPago: true },
        },
      },
    }),
  ]);

  const hojeDia = new Date().getDate();

  // Soma n meses a uma competência "AAAA-MM".
  const addComp = (comp: string, n: number) => {
    const [y, m] = comp.split("-").map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };

  const atrasados: Atraso[] = [];

  // Recorrentes mensais
  for (const p of atrasadosRows) {
    const vencido =
      p.competencia < competencia ||
      (p.competencia === competencia &&
        p.client.diaVencimento != null &&
        hojeDia > p.client.diaVencimento);
    if (!vencido) continue;
    const jaPago = p.valorPago == null ? 0 : Number(p.valorPago);
    atrasados.push({
      key: `m-${p.id}`,
      clienteId: p.client.id,
      clienteNome: p.client.nomeRazaoSocial,
      valor: Number(p.valor) - jaPago,
      competencia: p.competencia,
      label: "Mensalidade",
      dia: p.client.diaVencimento,
    });
  }

  // Cobranças avulsas: percorre as competências vencidas de cada cobrança.
  for (const c of chargesAtraso) {
    const inicio = competenciaDe(c.primeiroVencimento);
    const total = mesesEntre(inicio, competencia);
    if (total < 0) continue;
    const dia = diaVencimentoDe(c);
    for (let k = 0; k <= total; k++) {
      const comp = addComp(inicio, k);
      if (!venceEm(c, comp)) continue;
      const vencido =
        comp < competencia || (comp === competencia && hojeDia > dia);
      if (!vencido) continue;
      const reg = c.pagamentos.find((p) => p.competencia === comp);
      if (reg?.status === "PAGO") continue;
      const jaPago = reg?.valorPago == null ? 0 : Number(reg.valorPago);
      atrasados.push({
        key: `c-${c.id}-${comp}`,
        clienteId: c.client.id,
        clienteNome: c.client.nomeRazaoSocial,
        valor: Number(c.valor) - jaPago,
        competencia: comp,
        label: c.descricao ?? c.category.nome,
        dia,
      });
    }
  }

  // Renovações de hospedagem/domínio vencidas e não renovadas.
  for (const v of renovacoesVencidas(clients)) {
    atrasados.push({
      key: `r-${v.clientId}`,
      clienteId: v.clientId,
      clienteNome: v.nome,
      valor: v.valor ?? 0,
      competencia: competenciaDe(v.data),
      label: "Renovação de hospedagem",
      dia: v.data.getDate(),
    });
  }

  // Mais atrasado primeiro: ordena pela data de vencimento (competência + dia;
  // dia ausente = dia 1, e limitado ao último dia do mês).
  const dataVenc = (a: Atraso) => {
    const [y, m] = a.competencia.split("-").map(Number);
    const ultimo = new Date(y, m, 0).getDate();
    return new Date(y, m - 1, Math.min(a.dia ?? 1, ultimo)).getTime();
  };
  atrasados.sort(
    (a, b) =>
      dataVenc(a) - dataVenc(b) || a.clienteNome.localeCompare(b.clienteNome)
  );

  // Tarefas pendentes (com prazo) do Todoist — atrasadas primeiro.
  let tarefas: {
    id: string;
    titulo: string;
    url: string;
    vencimentoLabel: string | null;
    emDias: number | null;
    clienteNome: string | null;
  }[] = [];
  if (todoistConfigurado()) {
    try {
      const data = await getTarefasOperacional();
      tarefas = data.comVencimento
        .map((x) => ({ ...x.demanda, clienteNome: x.clienteNome }))
        .sort((a, b) => (a.emDias ?? 9999) - (b.emDias ?? 9999))
        .slice(0, 14);
    } catch {
      /* integração indisponível: mantém lista vazia */
    }
  }

  // Sugestões do gestor IA (tabela pode ainda não existir: ignora erro).
  const [sugestoesPendentes, sugestoesAltas] = await Promise.all([
    prisma.gestorSugestao.count({ where: { status: "PENDENTE" } }).catch(() => 0),
    prisma.gestorSugestao
      .count({ where: { status: "PENDENTE", prioridade: "ALTA" } })
      .catch(() => 0),
  ]);

  // Contagem de clientes por etapa (para o gráfico de rosca).
  const countByStage = new Map<string, number>();
  for (const r of rows)
    if (r.stageId)
      countByStage.set(r.stageId, (countByStage.get(r.stageId) ?? 0) + 1);

  // Resumo das cobranças do mês corrente (parciais contam pelo valor recebido).
  const recebido = pagamentos.reduce(
    (s, p) => s + (p.valorPago == null ? 0 : Number(p.valorPago)),
    0
  );
  const pendente = pagamentos.reduce(
    (s, p) => s + Number(p.valor) - (p.valorPago == null ? 0 : Number(p.valorPago)),
    0
  );
  const totalCobranca = recebido + pendente;
  const pctRecebido = totalCobranca > 0 ? (recebido / totalCobranca) * 100 : 0;

  // Dados para o donut chart por etapa do funil
  const donutData = stages.map((s) => ({
    label: s.nome,
    value: countByStage.get(s.id) ?? 0,
    color: s.cor ?? STAGE_DEFAULT_COLOR,
  }));

  // Dados para as barras horizontais de categoria. As cobranças avulsas do mês
  // entram na linha correspondente ao seu tipo (pontual/recorrente), para a
  // quebra bater com o faturamento total.
  const avulsasPorTipo = faturamentoAvulsasPorTipo(avulsas, competencia);
  const contagem = contagemPorCategoria(resumo.idsPorCategoria, avulsas, competencia);
  const barData = CATEGORIA_ORDER.map((c) => ({
    label: CATEGORIA_LABELS[c],
    count: contagem[c],
    revenue:
      resumo.porCategoria[c].faturamento +
      (c === "PONTUAL"
        ? avulsasPorTipo.PONTUAL
        : c === "RECORRENTE"
          ? avulsasPorTipo.RECORRENTE
          : 0),
  }));

  // Margem de lucro
  const margemPct =
    faturamentoMensal > 0
      ? ((lucro / faturamentoMensal) * 100).toFixed(0)
      : "0";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Painel</h1>
        <p className="text-sm text-text-secondary">
          Visão geral · {formatCompetencia(competencia)}
        </p>
      </div>

      {/* Sugestões pendentes do gestor de tráfego IA */}
      {sugestoesPendentes > 0 && (
        <Link
          href="/gestor-ia"
          className="card flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-surface-hover"
        >
          <span className="text-sm text-text-primary">
            <span className="font-semibold">Gestor IA:</span>{" "}
            {sugestoesPendentes} sugest{sugestoesPendentes === 1 ? "ão" : "ões"} de
            otimização pendente{sugestoesPendentes === 1 ? "" : "s"}
            {sugestoesAltas > 0 && (
              <span className="badge badge-danger ml-2">{sugestoesAltas} alta</span>
            )}
          </span>
          <span className="text-sm text-accent-primary">Ver sugestões →</span>
        </Link>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          BENTO GRID — Dashboard principal
          ═══════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Stat: Faturamento */}
        <StatCard
          label="Faturamento mensal"
          value={formatCurrency(faturamentoMensal)}
          hint="Cobranças do mês · hospedagem ÷12 · avulsas"
          icon={
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor">
              <path d="M10 2a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 0110 2zM10 15a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 0110 15zM10 7a3 3 0 100 6 3 3 0 000-6zM15.657 5.404a.75.75 0 10-1.06-1.06l-1.061 1.06a.75.75 0 001.06 1.06l1.06-1.06zM6.464 14.596a.75.75 0 10-1.06-1.06l-1.06 1.06a.75.75 0 001.06 1.06l1.06-1.06zM18 10a.75.75 0 01-.75.75h-1.5a.75.75 0 010-1.5h1.5A.75.75 0 0118 10zM5 10a.75.75 0 01-.75.75h-1.5a.75.75 0 010-1.5h1.5A.75.75 0 015 10zM14.596 15.657a.75.75 0 001.06-1.06l-1.06-1.061a.75.75 0 10-1.06 1.06l1.06 1.06zM5.404 6.464a.75.75 0 001.06-1.06l-1.06-1.06a.75.75 0 10-1.06 1.06l1.06 1.06z" />
            </svg>
          }
        />

        {/* Stat: Custo */}
        <StatCard
          label="Custo mensal"
          value={formatCurrency(custoMensal)}
          icon={
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor">
              <path fillRule="evenodd" d="M5.5 3A2.5 2.5 0 003 5.5v2.879a2.5 2.5 0 00.732 1.767l6.5 6.5a2.5 2.5 0 003.536 0l2.878-2.878a2.5 2.5 0 000-3.536l-6.5-6.5A2.5 2.5 0 008.38 3H5.5zM6 7a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
            </svg>
          }
        />

        {/* Stat: Lucro */}
        <StatCard
          label="Lucro estimado"
          value={formatCurrency(lucro)}
          accent={lucro >= 0 ? "text-status-success" : "text-status-error"}
          hint={`Margem ${margemPct}%`}
          icon={
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor">
              <path fillRule="evenodd" d="M12.577 4.878a.75.75 0 01.919-.53l4.78 1.281a.75.75 0 01.531.919l-1.281 4.78a.75.75 0 01-1.449-.387l.81-3.022a19.407 19.407 0 00-5.594 5.203.75.75 0 01-1.139.093L7 10.06l-4.72 4.72a.75.75 0 01-1.06-1.06l5.25-5.25a.75.75 0 011.06 0l3.074 3.073a20.923 20.923 0 015.545-4.93l-3.042.815a.75.75 0 01-.53-.919z" clipRule="evenodd" />
            </svg>
          }
        />

        {/* Stat: Clientes ativos */}
        <StatCard
          label="Clientes ativos"
          value={String(clients.filter((c) => c.contaComoAtivo).length)}
          hint={`${resumo.totalClientes} cadastrados no total`}
          icon={
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor">
              <path d="M7 8a3 3 0 100-6 3 3 0 000 6zM14.5 9a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM1.615 16.428a1.224 1.224 0 01-.569-1.175 6.002 6.002 0 0111.908 0c.058.467-.172.92-.57 1.174A9.953 9.953 0 017 18a9.953 9.953 0 01-5.385-1.572zM14.5 16h-.106c.07-.297.088-.611.048-.933a7.47 7.47 0 00-1.588-3.755 4.502 4.502 0 015.874 2.636.818.818 0 01-.36.98A7.465 7.465 0 0114.5 16z" />
            </svg>
          }
        />
      </div>

      {/* ═══════════════════════════════════════════════════════════════
          BENTO GRID — Gráficos (linha 2)
          ═══════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Pipeline de Status — Donut Chart (ocupa 5 colunas) */}
        <section className="card p-6 lg:col-span-5">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text-muted">
              Pipeline de clientes
            </h2>
            <Link
              href="/comercial"
              className="text-xs text-accent-primary hover:underline"
            >
              Ver Kanban →
            </Link>
          </div>
          <DonutChart data={donutData} />
        </section>

        {/* Categorias — Horizontal Bars (ocupa 4 colunas) */}
        <section className="card p-6 lg:col-span-4">
          <h2 className="mb-5 text-sm font-semibold uppercase tracking-wide text-text-muted">
            Receita por categoria
          </h2>
          <HorizontalBars data={barData} />
        </section>

        {/* Cobranças do mês — Progress (ocupa 3 colunas) */}
        <section className="card p-6 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text-muted">
              Cobranças do mês
            </h2>
            <Link
              href="/financeiro/cobrancas"
              className="text-xs text-accent-primary hover:underline"
            >
              Ver tudo →
            </Link>
          </div>

          {totalCobranca === 0 ? (
            <p className="text-sm text-text-muted">
              Nenhuma cobrança gerada para {formatCompetencia(competencia)}.{" "}
              <Link
                href="/financeiro/cobrancas"
                className="text-accent-primary hover:underline"
              >
                Gerar agora
              </Link>
              .
            </p>
          ) : (
            <div className="space-y-4">
              {/* Gauge visual circular */}
              <div className="mx-auto w-fit">
                <svg width="120" height="120" viewBox="0 0 120 120">
                  <circle
                    cx="60" cy="60" r="48"
                    fill="none"
                    stroke="var(--border-default)"
                    strokeWidth="10"
                  />
                  <circle
                    cx="60" cy="60" r="48"
                    fill="none"
                    stroke="var(--status-success)"
                    strokeWidth="10"
                    strokeDasharray={`${(pctRecebido / 100) * (2 * Math.PI * 48)} ${2 * Math.PI * 48}`}
                    strokeLinecap="round"
                    transform="rotate(-90 60 60)"
                    style={{ transition: "stroke-dasharray 0.8s ease" }}
                  />
                  <text x="60" y="56" textAnchor="middle" style={{ fontFamily: "'Inter', sans-serif", fontSize: "20px", fontWeight: 700 }} className="fill-text-primary">
                    {pctRecebido.toFixed(0)}%
                  </text>
                  <text x="60" y="72" textAnchor="middle" style={{ fontFamily: "'Inter', sans-serif", fontSize: "10px" }} className="fill-text-muted">
                    recebido
                  </text>
                </svg>
              </div>
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-status-success">Recebido</span>
                  <span className="sensivel nums font-medium">{formatCurrency(recebido)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-status-warning">Pendente</span>
                  <span className="sensivel nums font-medium">{formatCurrency(pendente)}</span>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <span className="text-text-muted">Total</span>
                  <span className="sensivel nums font-semibold">{formatCurrency(totalCobranca)}</span>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* ═══════════════════════════════════════════════════════════════
          Vencimentos/atrasados (esquerda) · Tarefas Todoist (direita)
          ═══════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Coluna esquerda: atrasados + próximos vencimentos */}
        <section className="card p-6">
          {atrasados.length > 0 && (
            <div className="mb-6">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-status-error">
                Pagamentos atrasados
                <span className="badge badge-danger">{atrasados.length}</span>
              </h2>
              <ul className="divide-y divide-border-subtle">
                {atrasados.map((p) => (
                  <li
                    key={p.key}
                    className="flex items-center justify-between gap-4 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/clientes/${p.clienteId}`}
                        className="font-medium text-accent-primary hover:underline"
                      >
                        {p.clienteNome}
                      </Link>
                      <span className="ml-2 text-xs text-text-muted">
                        {p.label} · {formatCompetencia(p.competencia)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 whitespace-nowrap">
                      <span className="sensivel nums text-text-secondary">
                        {formatCurrency(p.valor)}
                      </span>
                      <span className="text-xs font-medium text-status-error">
                        {`venceu ${formatDate(new Date(dataVenc(p)))}`}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-text-muted">
            Próximos vencimentos (14 dias)
          </h2>
          {vencimentos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <svg width="64" height="64" viewBox="0 0 64 64" fill="none" className="mb-3 text-text-muted opacity-30">
                <rect x="16" y="8" width="32" height="48" rx="4" stroke="currentColor" strokeWidth="2" />
                <rect x="22" y="4" width="20" height="8" rx="2" stroke="currentColor" strokeWidth="2" fill="var(--surface-card)" />
                <line x1="24" y1="24" x2="40" y2="24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 3" />
                <line x1="24" y1="32" x2="36" y2="32" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 3" />
                <line x1="24" y1="40" x2="32" y2="40" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 3" />
              </svg>
              <p className="text-sm text-text-muted">
                Nenhum vencimento ou renovação nos próximos 14 dias.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {vencimentos.map((v) => (
                <li
                  key={`${v.clientId}-${v.tipo}`}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/clientes/${v.clientId}`}
                      className="font-medium text-accent-primary hover:underline"
                    >
                      {v.nome}
                    </Link>
                    <span className="ml-2 text-xs text-text-muted">
                      {v.tipo === "MENSAL" ? "Mensalidade" : "Renovação"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 whitespace-nowrap">
                    <span className="sensivel nums text-text-secondary">
                      {formatCurrency(v.valor)}
                    </span>
                    <span
                      className={`text-xs ${
                        v.emDias < 0
                          ? "font-medium text-status-error"
                          : v.emDias <= 3
                            ? "font-medium text-status-warning"
                            : "text-text-muted"
                      }`}
                    >
                      {v.emDias < 0
                        ? `venceu há ${Math.abs(v.emDias)}d`
                        : v.emDias === 0
                          ? "hoje"
                          : `em ${v.emDias}d`}{" "}
                      · {formatDate(v.data)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Coluna direita: tarefas pendentes do Todoist */}
        <section className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text-muted">
              Tarefas pendentes (Todoist)
            </h2>
            <Link
              href="/tarefas"
              className="text-xs text-accent-primary hover:underline"
            >
              Ver todas →
            </Link>
          </div>
          {!todoistConfigurado() ? (
            <p className="py-8 text-center text-sm text-text-muted">
              Integração com o Todoist não configurada.
            </p>
          ) : tarefas.length === 0 ? (
            <p className="py-8 text-center text-sm text-text-muted">
              Nenhuma tarefa com prazo pendente.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {tarefas.map((t) => (
                <li key={t.id} className="flex items-start gap-2 py-2.5 text-sm">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-primary" />
                  <div className="min-w-0 flex-1">
                    <a
                      href={t.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-text-primary hover:underline"
                    >
                      {t.titulo}
                    </a>
                    {t.clienteNome && (
                      <span className="ml-2 text-xs text-text-muted">
                        {t.clienteNome}
                      </span>
                    )}
                  </div>
                  {t.vencimentoLabel && (
                    <span
                      className={`whitespace-nowrap text-xs ${
                        t.emDias !== null && t.emDias < 0
                          ? "font-medium text-status-error"
                          : t.emDias === 0
                            ? "font-medium text-status-warning"
                            : "text-text-muted"
                      }`}
                    >
                      {t.vencimentoLabel}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
