// Pagamentos em atraso de todas as categorias (usado pelo Painel e pelo
// conector do CRM no Claude): mensalidades, cobranças avulsas e renovações
// de hospedagem vencidas e não pagas, do mais atrasado para o mais recente.
import { prisma } from "@/lib/prisma";
import { renovacoesVencidas, type FinanceClient } from "@/lib/finance";
import { competenciaDe, diaVencimentoDe, mesesEntre, venceEm } from "@/lib/custom-charges";

export type Atraso = {
  key: string;
  clienteId: string;
  clienteNome: string;
  valor: number;
  competencia: string;
  label: string;
  dia: number | null;
};

// Data de vencimento do atraso (dia ausente = dia 1, limitado ao fim do mês).
export function dataVencimentoAtraso(a: Atraso): number {
  const [y, m] = a.competencia.split("-").map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  return new Date(y, m - 1, Math.min(a.dia ?? 1, ultimo)).getTime();
}

export async function listarAtrasados(competencia: string, clients: FinanceClient[]): Promise<Atraso[]> {
  // Pagamentos em atraso de TODAS as categorias: cobranças recorrentes mensais
  // + cobranças avulsas (todas as abas) que já venceram e não foram pagas.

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
  atrasados.sort(
    (a, b) =>
      dataVencimentoAtraso(a) - dataVencimentoAtraso(b) || a.clienteNome.localeCompare(b.clienteNome)
  );

  return atrasados;
}
