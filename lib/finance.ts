// Cálculos financeiros reutilizados por Painel, Financeiro e Cobranças.
// Funções puras (sem acesso a banco) — recebem os clientes já carregados.
import type { Categoria, TipoRelacao } from "@prisma/client";
import { CATEGORIA_ORDER } from "@/lib/labels";

// "1.234,56" ou "1234.56" -> number. null quando vazio/inválido.
export function parseValorBR(v: unknown): number | null {
  const raw = String(v ?? "").trim();
  if (!raw) return null;
  const n = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isNaN(n) ? null : n;
}

// Converte Prisma.Decimal | number | null em número (ou null).
export function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v as number);
  return Number.isNaN(n) ? null : n;
}

export type FinanceClient = {
  id: string;
  nomeRazaoSocial: string;
  categoria: Categoria;
  // Etapa do funil e se ela conta como cliente ativo (receita).
  stageId: string | null;
  contaComoAtivo: boolean;
  tipoRelacao: TipoRelacao;
  valorMensal: unknown;
  custoMensal: unknown;
  diaVencimento: number | null;
  dataRenovacao: Date | null;
  valorRenovacao: unknown;
};

export type FinanceSummary = {
  faturamentoMensal: number; // soma de valorMensal dos clientes ativos
  custoMensal: number; // soma de custoMensal dos clientes ativos
  lucro: number; // faturamento - custo
  totalClientes: number;
  porCategoria: Record<Categoria, { count: number; faturamento: number }>;
  // Ids dos clientes que faturam em cada linha (para somar com as avulsas).
  idsPorCategoria: Record<Categoria, Set<string>>;
};

function emptyPorCategoria(): Record<Categoria, { count: number; faturamento: number }> {
  return CATEGORIA_ORDER.reduce(
    (acc, c) => {
      acc[c] = { count: 0, faturamento: 0 };
      return acc;
    },
    {} as Record<Categoria, { count: number; faturamento: number }>
  );
}

// Parcela mensal da hospedagem: a cobrança é anual, então rateia por 12.
export function hospedagemMensal(c: FinanceClient): number {
  return (num(c.valorRenovacao) ?? 0) / 12;
}

// Resumo financeiro do mês.
//
// `cobrancasPorCliente` (clienteId -> valor cobrado na competência) faz o
// cálculo olhar para o que foi REALMENTE lançado no mês, e não só para o
// cadastro de hoje. Sem isso, um cliente que pagou e depois foi pausado
// sumiria do faturamento daquele mês.
export function summarize(
  clients: FinanceClient[],
  cobrancasPorCliente?: Map<string, number>
): FinanceSummary {
  const porCategoria = emptyPorCategoria();
  const idsPorCategoria = {
    RECORRENTE: new Set<string>(),
    PONTUAL: new Set<string>(),
    HOSPEDAGEM: new Set<string>(),
  } as Record<Categoria, Set<string>>;
  let faturamentoMensal = 0;
  let custoMensal = 0;

  for (const c of clients) {
    // Teve cobrança lançada neste mês? Então conta, mesmo que hoje esteja
    // pausado/encerrado. Senão, cai no valor do cadastro (clientes ativos).
    // Quem não entra no faturamento (prospect, pausado sem cobrança,
    // encerrado) também não entra na contagem da categoria.
    const cobrado = cobrancasPorCliente?.get(c.id);
    if (cobrado == null && !c.contaComoAtivo) continue;

    const v = cobrado ?? num(c.valorMensal) ?? 0;
    const hosp = hospedagemMensal(c);
    // Recorrente: cliente ativo (ou cobrado no mês). Pontual: só se tem valor
    // no mês (pontual parado numa etapa ativa, sem cobrança, não fatura).
    // Hospedagem: quem paga hospedagem (inclui recorrentes com o add-on).
    if (c.categoria === "RECORRENTE") idsPorCategoria.RECORRENTE.add(c.id);
    if (c.categoria === "PONTUAL" && v > 0) idsPorCategoria.PONTUAL.add(c.id);
    if (hosp > 0 || c.categoria === "HOSPEDAGEM") idsPorCategoria.HOSPEDAGEM.add(c.id);
    faturamentoMensal += v + hosp;
    // Mensalidade entra na categoria do cliente; a hospedagem rateada entra
    // sempre na linha "Hospedagem" (é receita de hospedagem).
    porCategoria[c.categoria].faturamento += v;
    porCategoria.HOSPEDAGEM.faturamento += hosp;
    custoMensal += num(c.custoMensal) ?? 0;
  }

  for (const cat of Object.keys(idsPorCategoria) as Categoria[])
    porCategoria[cat].count = idsPorCategoria[cat].size;

  return {
    faturamentoMensal,
    custoMensal,
    lucro: faturamentoMensal - custoMensal,
    totalClientes: clients.length,
    porCategoria,
    idsPorCategoria,
  };
}

// ---------------------------------------------------------------------------
// Próximos vencimentos / renovações
// ---------------------------------------------------------------------------
export type Vencimento = {
  clientId: string;
  nome: string;
  tipo: "MENSAL" | "RENOVACAO";
  data: Date;
  valor: number | null;
  emDias: number; // negativo = já venceu
};

function diffDias(de: Date, ate: Date): number {
  const MS = 24 * 60 * 60 * 1000;
  const a = new Date(de.getFullYear(), de.getMonth(), de.getDate());
  const b = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate());
  return Math.round((b.getTime() - a.getTime()) / MS);
}

// Próxima ocorrência de um dia do mês a partir de hoje (ajusta meses curtos).
function proximaDataDoDia(dia: number, hoje: Date): Date {
  const ultimoDiaMesAtual = new Date(
    hoje.getFullYear(),
    hoje.getMonth() + 1,
    0
  ).getDate();
  const diaEsteMes = Math.min(dia, ultimoDiaMesAtual);
  if (diaEsteMes >= hoje.getDate()) {
    return new Date(hoje.getFullYear(), hoje.getMonth(), diaEsteMes);
  }
  const ultimoDiaProx = new Date(
    hoje.getFullYear(),
    hoje.getMonth() + 2,
    0
  ).getDate();
  return new Date(
    hoje.getFullYear(),
    hoje.getMonth() + 1,
    Math.min(dia, ultimoDiaProx)
  );
}

export function proximosVencimentos(
  clients: FinanceClient[],
  dias = 14,
  hoje: Date = new Date()
): Vencimento[] {
  const out: Vencimento[] = [];

  for (const c of clients) {
    // Pagamento recorrente mensal (apenas clientes ativos com dia definido)
    if (c.contaComoAtivo && c.diaVencimento) {
      const data = proximaDataDoDia(c.diaVencimento, hoje);
      const emDias = diffDias(hoje, data);
      if (emDias >= 0 && emDias <= dias) {
        out.push({
          clientId: c.id,
          nome: c.nomeRazaoSocial,
          tipo: "MENSAL",
          data,
          valor: num(c.valorMensal),
          emDias,
        });
      }
    }

    // Renovação de hospedagem/domínio (data específica). As já vencidas não
    // entram aqui: vão para "Pagamentos atrasados" (renovacoesVencidas).
    if (c.dataRenovacao) {
      const emDias = diffDias(hoje, c.dataRenovacao);
      if (emDias >= 0 && emDias <= dias) {
        out.push({
          clientId: c.id,
          nome: c.nomeRazaoSocial,
          tipo: "RENOVACAO",
          data: c.dataRenovacao,
          valor: num(c.valorRenovacao),
          emDias,
        });
      }
    }
  }

  return out.sort((a, b) => a.emDias - b.emDias);
}

// Renovações de hospedagem/domínio já vencidas e ainda não marcadas como
// renovadas (o "Marcar renovado" empurra a data em +1 ano).
export function renovacoesVencidas(
  clients: FinanceClient[],
  hoje: Date = new Date()
): Vencimento[] {
  const out: Vencimento[] = [];
  for (const c of clients) {
    if (!c.dataRenovacao) continue;
    const emDias = diffDias(hoje, c.dataRenovacao);
    if (emDias < 0)
      out.push({
        clientId: c.id,
        nome: c.nomeRazaoSocial,
        tipo: "RENOVACAO",
        data: c.dataRenovacao,
        valor: num(c.valorRenovacao),
        emDias,
      });
  }
  return out.sort((a, b) => a.emDias - b.emDias);
}
