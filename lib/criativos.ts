// Agente Criativos: fila de pedidos de imagens e vídeos de anúncio.
//  - Pedidos: o dono (ficha do cliente), o Gestor IA (sugestão de criativo
//    novo) e o Monitor (alerta de frequência alta ou CTR caindo).
//  - A tarefa agendada gera: imagem pelo Kairogen (com teto de créditos por
//    mês), vídeo pelo HyperFrames a partir dos takes do Drive; segue as skills
//    e os agentes de criação do playbook e as notas do dono.
//  - O dono aprova, pede ajuste (com nota) ou reprova. Aprovado, o agente sobe
//    o anúncio PAUSADO no NoBreakAds.
import { Prisma, type StatusCriativo } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { carregarPerfil } from "@/lib/documentos";

export class ErroCriativo extends Error {}

export const FORMATOS_CRIATIVO = ["IMAGEM", "VIDEO", "CARROSSEL"] as const;
export type FormatoCriativo = (typeof FORMATOS_CRIATIVO)[number];
export const ROTULO_FORMATO: Record<FormatoCriativo, string> = {
  IMAGEM: "Imagem",
  VIDEO: "Vídeo",
  CARROSSEL: "Carrossel",
};
export const ROTULO_STATUS_CRIATIVO: Record<StatusCriativo, string> = {
  PEDIDO: "Na fila",
  GERANDO: "Criando",
  PARA_APROVAR: "Para aprovar",
  AJUSTE: "Ajuste pedido",
  APROVADO: "Aprovado",
  PUBLICADO: "Publicado (pausado)",
  REPROVADO: "Reprovado",
  ERRO: "Erro",
  CANCELADO: "Cancelado",
};
export const ROTULO_ORIGEM: Record<string, string> = {
  MANUAL: "Pedido por você",
  GESTOR: "Pedido pelo Gestor IA",
  MONITOR: "Pedido pelo Monitor",
};

// Skills, agentes e regras do playbook que orientam a criação (lidos na
// versão atual pela tarefa agendada).
export const PLAYBOOK_CRIATIVOS = [
  "trafego-pro-criativos-ganchos",
  "trafego-pro-copy-anuncio",
  "agente-designer-de-midias",
  "agente-motion",
  "agente-critico-criativo",
  "regra-padrao-criativo",
  "hab-criacao-de-pecas-de-anuncio",
  "hab-critica-de-criativos",
  "hab-direcao-de-arte-de-cards",
  "hab-roteiro-e-entrega-de-motion",
  "hab-producao-de-motion-com-repositorio",
];

const ABERTOS: StatusCriativo[] = ["PEDIDO", "GERANDO", "PARA_APROVAR", "AJUSTE"];
const MAX_TENTATIVAS = 3;
const LEASE_MS = 45 * 60 * 1000;

function mesSP(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" })
    .format(d)
    .slice(0, 7);
}
function inicioDoMesSP(d = new Date()) {
  const [a, m] = mesSP(d).split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, 1, 3, 0, 0)); // 00:00 em São Paulo
}

type Evento = { em: string; acao: string; nota?: string | null; por?: string | null };
const historicoDe = (v: Prisma.JsonValue | null): Evento[] => (Array.isArray(v) ? (v as Evento[]) : []);
const comEvento = (v: Prisma.JsonValue | null, e: Omit<Evento, "em">) =>
  [...historicoDe(v), { em: new Date().toISOString(), ...e }] as unknown as Prisma.InputJsonValue;

export async function orcamentoCriativos() {
  const perfil = await carregarPerfil();
  const teto = perfil?.criativosTetoMensal ?? 200;
  const agg = await prisma.pedidoCriativo.aggregate({
    where: { entregueEm: { gte: inicioDoMesSP() } },
    _sum: { creditos: true },
  });
  const usado = agg._sum.creditos ?? 0;
  return { mes: mesSP(), teto, usado, disponivel: Math.max(0, teto - usado), automaticos: perfil?.criativosAutomaticos ?? true };
}

export const pedidoSchema = z.object({
  formato: z.enum(FORMATOS_CRIATIVO),
  quantidade: z.number().int().min(1).max(6).default(3),
  objetivo: z.string().trim().max(500).optional(),
  observacoes: z.string().trim().max(2000).optional(),
  referencias: z.array(z.string().trim().max(500)).max(10).default([]),
  conjuntoAlvo: z.string().trim().max(200).optional(),
});

export async function pedirCriativo(
  clientId: string,
  d: z.infer<typeof pedidoSchema>,
  extra: { origem?: "MANUAL" | "GESTOR" | "MONITOR"; sugestaoId?: string | null; userId?: string | null } = {}
) {
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!c) throw new ErroCriativo("Cliente não encontrado.");
  return prisma.pedidoCriativo.create({
    data: {
      clientId,
      origem: extra.origem ?? "MANUAL",
      sugestaoId: extra.sugestaoId ?? null,
      formato: d.formato,
      quantidade: d.quantidade,
      objetivo: d.objetivo || null,
      observacoes: d.observacoes || null,
      referencias: d.referencias.filter(Boolean),
      conjuntoAlvo: d.conjuntoAlvo || null,
      pedidoPorId: extra.userId ?? null,
      historico: [{ em: new Date().toISOString(), acao: "PEDIDO", por: ROTULO_ORIGEM[extra.origem ?? "MANUAL"] }],
    },
  });
}

// Pedido automático (Gestor IA / Monitor): no máximo um aberto por cliente,
// e só se o dono deixou ligado no perfil da agência.
export async function pedidoAutomatico(
  clientId: string | null,
  origem: "GESTOR" | "MONITOR",
  motivo: string,
  sugestaoId?: string | null
) {
  if (!clientId) return null;
  const { automaticos } = await orcamentoCriativos();
  if (!automaticos) return null;
  const aberto = await prisma.pedidoCriativo.findFirst({
    where: { clientId, origem: { in: ["GESTOR", "MONITOR"] }, status: { in: ABERTOS } },
    select: { id: true },
  });
  if (aberto) return null;
  return pedirCriativo(
    clientId,
    { formato: "IMAGEM", quantidade: 3, observacoes: motivo.slice(0, 2000), referencias: [] },
    { origem, sugestaoId }
  );
}

// Contexto completo para gerar (ou publicar) um pedido.
export async function contextoCriativo(id: string) {
  const p = await prisma.pedidoCriativo.findUnique({
    where: { id },
    include: {
      client: {
        select: {
          id: true,
          nomeRazaoSocial: true,
          nicho: true,
          cidade: true,
          estado: true,
          observacoes: true,
          tipoConta: true,
          cpaAlvo: true,
          ticketMedio: true,
          nobreakAdsClientId: true,
          pastaDriveId: true,
        },
      },
    },
  });
  if (!p) throw new ErroCriativo("Pedido não encontrado.");
  const [sugestao, aprendizados, perfil, orcamento] = await Promise.all([
    p.sugestaoId
      ? prisma.gestorSugestao.findUnique({
          where: { id: p.sugestaoId },
          select: { titulo: true, detalhe: true, plataforma: true, categoria: true, acao: true },
        })
      : null,
    // O que o dono aprovou, ajustou ou reprovou antes neste cliente (aprender
    // o gosto dele sem prender a um estilo fixo).
    prisma.pedidoCriativo.findMany({
      where: { clientId: p.clientId, id: { not: p.id }, status: { in: ["APROVADO", "PUBLICADO", "REPROVADO", "AJUSTE"] } },
      orderBy: { criadoEm: "desc" },
      take: 15,
      select: { formato: true, status: true, conceito: true, notaDono: true, historico: true, entregas: true, criadoEm: true },
    }),
    carregarPerfil(),
    orcamentoCriativos(),
  ]);
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    pedido: {
      id: p.id,
      origem: p.origem,
      formato: p.formato,
      quantidade: p.quantidade,
      objetivo: p.objetivo,
      observacoes: p.observacoes,
      referencias: p.referencias,
      status: p.status,
      conjuntoAlvo: p.conjuntoAlvo,
      historico: historicoDe(p.historico),
      entregasAnteriores: p.entregas,
      conceitoAnterior: p.conceito,
      tentativas: p.tentativas,
    },
    cliente: {
      id: p.client.id,
      nome: p.client.nomeRazaoSocial,
      nicho: p.client.nicho,
      cidade: [p.client.cidade, p.client.estado].filter(Boolean).join("/") || null,
      descricao: p.client.observacoes,
      tipoConta: p.client.tipoConta,
      cpaAlvo: num(p.client.cpaAlvo),
      ticketMedio: num(p.client.ticketMedio),
      nobreakAdsClientId: p.client.nobreakAdsClientId,
      pastaDriveId: p.client.pastaDriveId,
    },
    sugestao,
    aprendizados: aprendizados.map((a) => ({
      formato: a.formato,
      resultado: a.status,
      conceito: a.conceito,
      nota: a.notaDono,
      historico: historicoDe(a.historico).filter((e) => e.nota),
      em: a.criadoEm,
    })),
    playbook: PLAYBOOK_CRIATIVOS,
    agencia: perfil ? { nome: perfil.nome, pastaClientesDriveId: perfil.pastaClientesDriveId } : null,
    orcamento,
  };
}

// A tarefa agendada pega o trabalho: pedidos para criar (respeitando o teto
// de créditos para imagem/carrossel) e aprovados para publicar.
export async function assumirTrabalho(limite = 2) {
  const agora = new Date();
  const orcamento = await orcamentoCriativos();
  const semCredito = orcamento.disponivel <= 0;
  const filtroCriar: Prisma.PedidoCriativoWhereInput = {
    tentativas: { lt: MAX_TENTATIVAS },
    OR: [{ status: { in: ["PEDIDO", "AJUSTE"] } }, { status: "GERANDO", travadoAte: { lt: agora } }],
    ...(semCredito ? { formato: "VIDEO" } : {}),
  };
  const candidatos = await prisma.pedidoCriativo.findMany({
    where: filtroCriar,
    orderBy: [{ status: "asc" }, { criadoEm: "asc" }],
    take: limite * 3,
    select: { id: true },
  });
  const criar: string[] = [];
  for (const { id } of candidatos) {
    if (criar.length >= limite) break;
    const r = await prisma.pedidoCriativo.updateMany({
      where: { id, ...filtroCriar },
      data: { status: "GERANDO", travadoAte: new Date(Date.now() + LEASE_MS), tentativas: { increment: 1 } },
    });
    if (r.count === 1) criar.push(id);
  }
  // Publicação: aprovados com publicação pendente (trava curta no próprio pedido).
  const paraPublicar = await prisma.pedidoCriativo.findMany({
    where: {
      status: "APROVADO",
      publicacao: { path: ["pendente"], equals: true },
      OR: [{ travadoAte: null }, { travadoAte: { lt: agora } }],
    },
    take: 5,
    select: { id: true },
  });
  const publicar: string[] = [];
  for (const { id } of paraPublicar) {
    const r = await prisma.pedidoCriativo.updateMany({
      where: { id, status: "APROVADO", OR: [{ travadoAte: null }, { travadoAte: { lt: agora } }] },
      data: { travadoAte: new Date(Date.now() + LEASE_MS) },
    });
    if (r.count === 1) publicar.push(id);
  }
  return {
    orcamento,
    criar: await Promise.all(criar.map(contextoCriativo)),
    publicar: await Promise.all(publicar.map(contextoCriativo)),
  };
}

export const entregaSchema = z.object({
  conceito: z.string().min(3).max(4000),
  creditos: z.number().int().min(0).max(1000).default(0),
  entregas: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        tipo: z.enum(["imagem", "video"]),
        nome: z.string().min(1).max(200),
        url: z.string().url().max(500),
        driveId: z.string().max(200).optional(),
        formato: z.string().max(10).optional(), // 1:1, 4:5, 9:16...
        gancho: z.string().max(300).optional(),
        texto: z.string().max(2200).optional(), // texto principal do anúncio
        titulo: z.string().max(200).optional(),
      })
    )
    .min(1)
    .max(12),
});

export async function entregarCriativo(id: string, d: z.infer<typeof entregaSchema>) {
  const p = await prisma.pedidoCriativo.findUnique({ where: { id }, select: { status: true, historico: true, creditos: true, clientId: true } });
  if (!p) throw new ErroCriativo("Pedido não encontrado.");
  if (p.status === "CANCELADO") throw new ErroCriativo("O pedido foi cancelado.");
  await prisma.pedidoCriativo.update({
    where: { id },
    data: {
      status: "PARA_APROVAR",
      conceito: d.conceito,
      entregas: d.entregas.map((e) => ({ ...e, aprovada: null })) as unknown as Prisma.InputJsonValue,
      creditos: p.creditos + d.creditos,
      entregueEm: new Date(),
      erro: null,
      travadoAte: null,
      historico: comEvento(p.historico, { acao: "ENTREGUE", nota: `${d.entregas.length} peça(s), ${d.creditos} crédito(s)`, por: "Agente Criativos" }),
    },
  });
  return { ok: true };
}

export async function falharCriativo(id: string, erro: string, publicacao = false) {
  const p = await prisma.pedidoCriativo.findUnique({ where: { id }, select: { status: true, tentativas: true, historico: true, publicacao: true } });
  if (!p) throw new ErroCriativo("Pedido não encontrado.");
  if (publicacao) {
    await prisma.pedidoCriativo.update({
      where: { id },
      data: {
        travadoAte: null,
        erro: erro.slice(0, 2000),
        publicacao: { ...((p.publicacao as object) ?? {}), pendente: false, erro: erro.slice(0, 500) } as Prisma.InputJsonValue,
        historico: comEvento(p.historico, { acao: "ERRO_PUBLICACAO", nota: erro.slice(0, 300), por: "Agente Criativos" }),
      },
    });
    return { status: p.status };
  }
  if (p.status !== "GERANDO") return { status: p.status };
  const status: StatusCriativo = p.tentativas >= MAX_TENTATIVAS ? "ERRO" : "PEDIDO";
  await prisma.pedidoCriativo.update({
    where: { id },
    data: { status, erro: erro.slice(0, 2000), travadoAte: null, historico: comEvento(p.historico, { acao: "ERRO", nota: erro.slice(0, 300), por: "Agente Criativos" }) },
  });
  return { status };
}

export const decisaoSchema = z.object({
  acao: z.enum(["APROVAR", "AJUSTE", "REPROVAR"]),
  nota: z.string().trim().max(2000).optional(),
  aprovadas: z.array(z.string()).max(12).default([]),
  publicar: z.boolean().default(true),
  conjuntoAlvo: z.string().trim().max(200).optional(),
});

export async function decidirCriativo(id: string, d: z.infer<typeof decisaoSchema>, quem: string) {
  const p = await prisma.pedidoCriativo.findUnique({ where: { id }, select: { status: true, entregas: true, historico: true, conjuntoAlvo: true } });
  if (!p) throw new ErroCriativo("Pedido não encontrado.");
  if (p.status !== "PARA_APROVAR") throw new ErroCriativo("Esse pedido não está esperando aprovação.");
  const nota = d.nota?.trim() || null;
  if (d.acao === "AJUSTE" && !nota) throw new ErroCriativo("Escreva o que precisa mudar.");
  const entregas = (Array.isArray(p.entregas) ? p.entregas : []) as { id: string; aprovada?: boolean | null }[];
  if (d.acao === "APROVAR") {
    const ids = d.aprovadas.length ? new Set(d.aprovadas) : new Set(entregas.map((e) => e.id));
    if (![...ids].some((i) => entregas.some((e) => e.id === i))) throw new ErroCriativo("Escolha pelo menos uma peça.");
    const alvo = d.conjuntoAlvo || p.conjuntoAlvo || null;
    await prisma.pedidoCriativo.update({
      where: { id },
      data: {
        status: "APROVADO",
        notaDono: nota,
        conjuntoAlvo: alvo,
        resolvidoEm: new Date(),
        entregas: entregas.map((e) => ({ ...e, aprovada: ids.has(e.id) })) as unknown as Prisma.InputJsonValue,
        publicacao: { pendente: d.publicar, modo: d.publicar ? "pausado" : "manual" } as Prisma.InputJsonValue,
        historico: comEvento(p.historico, { acao: "APROVADO", nota, por: quem }),
      },
    });
    return { status: "APROVADO" as const };
  }
  const status: StatusCriativo = d.acao === "AJUSTE" ? "AJUSTE" : "REPROVADO";
  await prisma.pedidoCriativo.update({
    where: { id },
    data: {
      status,
      notaDono: nota,
      resolvidoEm: d.acao === "REPROVAR" ? new Date() : null,
      // Ajuste volta para a fila com uma tentativa nova.
      ...(d.acao === "AJUSTE" ? { tentativas: 0, travadoAte: null } : {}),
      historico: comEvento(p.historico, { acao: status, nota, por: quem }),
    },
  });
  return { status };
}

export const publicacaoSchema = z.object({
  anuncios: z.array(z.object({ id: z.string().max(60), nome: z.string().max(200).optional(), conjunto: z.string().max(200).optional() })).min(1).max(12),
  detalhe: z.string().max(1000).optional(),
});

export async function registrarPublicacao(id: string, d: z.infer<typeof publicacaoSchema>) {
  const p = await prisma.pedidoCriativo.findUnique({ where: { id }, select: { status: true, historico: true, clientId: true } });
  if (!p) throw new ErroCriativo("Pedido não encontrado.");
  if (p.status !== "APROVADO") throw new ErroCriativo("Só um pedido aprovado pode ser publicado.");
  await prisma.pedidoCriativo.update({
    where: { id },
    data: {
      status: "PUBLICADO",
      publicadoEm: new Date(),
      travadoAte: null,
      erro: null,
      publicacao: { pendente: false, modo: "pausado", anuncios: d.anuncios, detalhe: d.detalhe ?? null } as unknown as Prisma.InputJsonValue,
      historico: comEvento(p.historico, { acao: "PUBLICADO", nota: `${d.anuncios.length} anúncio(s) pausado(s)`, por: "Agente Criativos" }),
    },
  });
  await prisma.clientNote
    .create({ data: { clientId: p.clientId, conteudo: `[Criativos] ${d.anuncios.length} anúncio(s) criado(s) PAUSADO(S) no NoBreakAds. Ative quando quiser.` } })
    .catch(() => {});
  return { ok: true };
}

export async function cancelarCriativo(id: string) {
  const r = await prisma.pedidoCriativo.updateMany({
    where: { id, status: { in: ["PEDIDO", "AJUSTE", "ERRO", "PARA_APROVAR"] } },
    data: { status: "CANCELADO", travadoAte: null },
  });
  if (r.count === 0) throw new ErroCriativo("Esse pedido não pode mais ser cancelado.");
}

export async function refazerCriativo(id: string) {
  const r = await prisma.pedidoCriativo.updateMany({
    where: { id, status: "ERRO" },
    data: { status: "PEDIDO", tentativas: 0, erro: null, travadoAte: null },
  });
  if (r.count === 0) throw new ErroCriativo("Só dá para tentar de novo um pedido com erro.");
}
