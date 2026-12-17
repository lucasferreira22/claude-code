// Revisão mensal do playbook (etapa 6). A tarefa agendada do Claude:
//  1. lê o que está para vencer e as evidências internas (resultados das
//     intervenções, notas do dono, propostas já abertas);
//  2. pesquisa as mudanças oficiais das plataformas no mês;
//  3. propõe ALTERAR / REVALIDAR / ARQUIVAR / CRIAR com motivo e fontes;
//  4. fecha a revisão do mês com um resumo.
// Nada muda no playbook sem o dono aprovar.
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ErroPlaybook, TIPOS_ITEM, TIPOS_PROPOSTA, proporMudanca, resolverProposta } from "@/lib/playbook";
import { placar } from "@/lib/intervencoes";

export const PREFIXO_AUTOR = "Revisão mensal";
const DIAS_A_FRENTE = 35;

// Mês civil de São Paulo (AAAA-MM).
export function mesSP(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" })
    .format(d)
    .slice(0, 7);
}
export const autorRevisao = (mes: string) => `${PREFIXO_AUTOR} ${mes}`;

export async function contextoRevisao(mes = mesSP()) {
  const limite = new Date(Date.now() + DIAS_A_FRENTE * 86_400_000);
  const desdeNotas = new Date(Date.now() - 60 * 86_400_000);
  const [paraConferir, total, pendentes, revisaoDoMes, ultima, resultados, notas] = await Promise.all([
    prisma.playbookItem.findMany({
      where: { ativo: true, OR: [{ revisarEm: null }, { revisarEm: { lte: limite } }] },
      orderBy: [{ revisarEm: "asc" }],
      select: { slug: true, tipo: true, categoria: true, titulo: true, origem: true, versaoAtual: true, verificadoEm: true, revisarEm: true },
    }),
    prisma.playbookItem.count({ where: { ativo: true } }),
    prisma.playbookProposta.findMany({
      where: { status: "PENDENTE" },
      orderBy: { criadoEm: "asc" },
      select: { id: true, tipo: true, resumo: true, propostoPor: true, criadoEm: true, item: { select: { slug: true } } },
    }),
    prisma.playbookRevisao.findUnique({ where: { mes } }),
    prisma.playbookRevisao.findFirst({ where: { concluidaEm: { not: null } }, orderBy: { concluidaEm: "desc" } }),
    placar(),
    prisma.gestorNota.findMany({
      where: { criadoEm: { gte: desdeNotas } },
      orderBy: { criadoEm: "desc" },
      take: 80,
      select: {
        texto: true,
        geral: true,
        criadoEm: true,
        sugestao: { select: { categoria: true, plataforma: true, titulo: true, status: true, client: { select: { nomeRazaoSocial: true } } } },
      },
    }),
  ]);
  const agora = new Date();
  return {
    mes,
    totalItensAtivos: total,
    paraConferir: paraConferir.map((i) => ({
      ...i,
      vencido: !i.revisarEm || i.revisarEm < agora,
    })),
    propostasPendentes: pendentes.map((p) => ({
      id: p.id,
      slug: p.item?.slug ?? null,
      tipo: p.tipo,
      resumo: p.resumo,
      propostoPor: p.propostoPor,
      criadoEm: p.criadoEm,
    })),
    revisaoDoMes,
    ultimaRevisao: ultima ? { mes: ultima.mes, concluidaEm: ultima.concluidaEm, resumo: ultima.resumo, fontes: ultima.fontes } : null,
    resultadosIntervencoes: resultados,
    notasDoDono: notas.map((n) => ({
      texto: n.texto,
      geral: n.geral,
      criadoEm: n.criadoEm,
      cliente: n.sugestao.client?.nomeRazaoSocial ?? null,
      sugestao: { categoria: n.sugestao.categoria, plataforma: n.sugestao.plataforma, titulo: n.sugestao.titulo, status: n.sugestao.status },
    })),
  };
}

export const propostaRevisaoSchema = z.object({
  tipo: z.enum(TIPOS_PROPOSTA),
  slug: z.string().optional(),
  resumo: z.string().min(3).max(200),
  motivo: z.string().min(3).max(4000),
  fontes: z.array(z.string().max(500)).min(1, "Cite ao menos uma fonte").max(20),
  conteudo: z.string().optional(),
  arquivos: z.record(z.string().nullable()).optional(),
  novo_item: z
    .object({ slug: z.string(), tipo: z.enum(TIPOS_ITEM), categoria: z.string(), titulo: z.string(), descricao: z.string() })
    .optional(),
});

async function garantirRevisao(mes: string) {
  return prisma.playbookRevisao.upsert({ where: { mes }, create: { mes, fontes: [] }, update: {} });
}

async function contarPropostas(mes: string) {
  return prisma.playbookProposta.count({ where: { propostoPor: autorRevisao(mes) } });
}

// Registra uma proposta da revisão. Repetir a mesma (item + tipo, ainda
// pendente, da mesma revisão) não duplica.
export async function proporNaRevisao(mes: string, d: z.infer<typeof propostaRevisaoSchema>) {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new ErroPlaybook("Mês inválido (AAAA-MM).");
  await garantirRevisao(mes);
  if (d.slug && d.tipo !== "CRIAR") {
    const igual = await prisma.playbookProposta.findFirst({
      where: { status: "PENDENTE", tipo: d.tipo, propostoPor: autorRevisao(mes), item: { slug: d.slug } },
      select: { id: true },
    });
    if (igual) return { id: igual.id, duplicada: true };
  }
  const id = await proporMudanca({
    tipo: d.tipo,
    slug: d.slug,
    resumo: d.resumo,
    motivo: d.motivo,
    fontes: d.fontes,
    conteudo: d.conteudo,
    arquivos: d.arquivos,
    dadosItem: d.novo_item,
    propostoPor: autorRevisao(mes),
  });
  await prisma.playbookRevisao.update({ where: { mes }, data: { propostas: await contarPropostas(mes) } });
  return { id, duplicada: false };
}

export const conclusaoRevisaoSchema = z.object({
  resumo: z.string().min(3).max(4000),
  fontes: z.array(z.string().max(500)).max(60).default([]),
  itens: z
    .array(
      z.object({
        slug: z.string(),
        resultado: z.enum(["ALTERAR", "REVALIDAR", "ARQUIVAR", "CRIAR", "SEM_MUDANCA"]),
        nota: z.string().max(500).optional(),
      })
    )
    .max(300)
    .default([]),
});

export async function concluirRevisao(mes: string, d: z.infer<typeof conclusaoRevisaoSchema>) {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new ErroPlaybook("Mês inválido (AAAA-MM).");
  await garantirRevisao(mes);
  return prisma.playbookRevisao.update({
    where: { mes },
    data: {
      resumo: d.resumo,
      fontes: [...new Set(d.fontes)],
      itens: d.itens as unknown as Prisma.InputJsonValue,
      propostas: await contarPropostas(mes),
      concluidaEm: new Date(),
    },
  });
}

export async function ultimasRevisoes(n = 6) {
  return prisma.playbookRevisao.findMany({ orderBy: { mes: "desc" }, take: n });
}

// Aprova de uma vez as revalidações pendentes ("continua válido"): só as do
// tipo REVALIDAR, que não mudam texto nenhum, apenas renovam o prazo.
export async function aprovarRevalidacoes(quem: { id: string; nome: string }) {
  const ps = await prisma.playbookProposta.findMany({
    where: { status: "PENDENTE", tipo: "REVALIDAR" },
    select: { id: true },
  });
  let ok = 0;
  for (const p of ps) {
    try {
      await resolverProposta(p.id, true, quem, "Aprovada em lote (revalidações).");
      ok++;
    } catch (e) {
      if (!(e instanceof ErroPlaybook)) throw e;
    }
  }
  return ok;
}
