// Gestor de tráfego IA: recebe as análises da tarefa agendada e guarda as
// sugestões por cliente. A tarefa se autentica com uma chave gerada no CRM
// (tela Gestor IA); no banco fica só o hash SHA-256 dela.
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizarNome } from "@/lib/nobreakads";

const ID_CHAVE = "gestor-ia";

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Gera uma chave nova (invalida a anterior) e devolve o valor UMA vez.
export async function gerarChaveGestor(userId: string): Promise<string> {
  const token = `gia_${randomBytes(32).toString("base64url")}`;
  const metadados = {
    tokenHash: hash(token),
    geradaEm: new Date().toISOString(),
    geradaPor: userId,
  } as Prisma.InputJsonValue;
  await prisma.integracao.upsert({
    where: { id: ID_CHAVE },
    create: { id: ID_CHAVE, metadados },
    update: { metadados },
  });
  return token;
}

export async function statusChaveGestor(): Promise<{ geradaEm: string | null }> {
  const l = await prisma.integracao
    .findUnique({ where: { id: ID_CHAVE } })
    .catch(() => null);
  const m = (l?.metadados as Record<string, string> | null) ?? {};
  return { geradaEm: m.tokenHash ? m.geradaEm ?? null : null };
}

export async function chaveValida(authorization: string | null): Promise<boolean> {
  const token = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
  if (!token) return false;
  const l = await prisma.integracao.findUnique({ where: { id: ID_CHAVE } });
  const esperado = (l?.metadados as Record<string, string> | null)?.tokenHash;
  if (!esperado) return false;
  const a = Buffer.from(hash(token), "hex");
  const b = Buffer.from(esperado, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Formato do envio (documentado no prompt da tarefa agendada)
// ---------------------------------------------------------------------------
export const CATEGORIAS = [
  "CRIATIVO",
  "CAMPANHA",
  "TERMOS",
  "ORCAMENTO",
  "ALERTA",
  "PARADO",
  "OUTRO",
] as const;

// Ação executável que acompanha a sugestão. Só três tipos, com ids numéricos
// das plataformas e o id do vínculo da conta no NoBreakAds.
const idNum = z.string().trim().regex(/^\d{1,30}$/);
const base = {
  accountId: z.string().trim().min(1).max(64),
  objetoId: idNum,
  objetoNome: z.string().trim().max(200).optional(),
};
// Mais objetos da mesma conta e do mesmo nível, aplicados no mesmo clique
// (ex.: pausar 2 anúncios, negativar nas 2 campanhas de Pesquisa).
const outro = z.object({ objetoId: idNum, objetoNome: z.string().trim().max(200).optional() });
const outroOrcamento = outro.extend({
  novoOrcamentoDiarioCentavos: z.number().int().positive().max(100_000_00),
});
const orcamento = z.number().int().positive().max(100_000_00);
export const acaoSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("PAUSAR"),
    plataforma: z.enum(["META", "GOOGLE"]),
    nivel: z.enum(["campaign", "adset", "ad", "ad_group"]),
    ...base,
    mais: z.array(outro).max(9).optional(),
  }),
  z.object({
    tipo: z.literal("ATIVAR"),
    plataforma: z.enum(["META", "GOOGLE"]),
    nivel: z.enum(["campaign", "adset", "ad", "ad_group"]),
    ...base,
    mais: z.array(outro).max(9).optional(),
  }),
  z.object({
    tipo: z.literal("ORCAMENTO"),
    plataforma: z.enum(["META", "GOOGLE"]),
    nivel: z.enum(["campaign", "adset"]),
    novoOrcamentoDiarioCentavos: orcamento,
    ...base,
    mais: z.array(outroOrcamento).max(9).optional(),
  }),
  z.object({
    tipo: z.literal("NEGATIVAR"),
    plataforma: z.literal("GOOGLE"),
    nivel: z.enum(["campaign", "ad_group"]),
    termos: z
      .array(
        z.object({
          texto: z.string().trim().min(1).max(80),
          correspondencia: z.enum(["EXACT", "PHRASE", "BROAD"]).default("EXACT"),
        })
      )
      .min(1)
      .max(20),
    ...base,
    mais: z.array(outro).max(9).optional(),
  }),
]);
export type Acao = z.infer<typeof acaoSchema>;

// Todos os objetos da ação (o principal + "mais"), sem repetidos.
export type Alvo = { id: string; nome?: string; novo?: number };
export function alvosDe(a: Acao): Alvo[] {
  const lista: Alvo[] = [
    {
      id: a.objetoId,
      nome: a.objetoNome,
      novo: a.tipo === "ORCAMENTO" ? a.novoOrcamentoDiarioCentavos : undefined,
    },
    ...((a.mais ?? []) as { objetoId: string; objetoNome?: string; novoOrcamentoDiarioCentavos?: number }[]).map(
      (m) => ({ id: m.objetoId, nome: m.objetoNome, novo: m.novoOrcamentoDiarioCentavos })
    ),
  ];
  const vistos = new Set<string>();
  return lista.filter((x) => (vistos.has(x.id) ? false : (vistos.add(x.id), true)));
}

export const analiseSchema = z.object({
  rodadaId: z.string().trim().min(1).max(120),
  rodadaEm: z.string().datetime({ offset: true }).optional(),
  resumo: z.string().max(4000).optional(),
  sugestoes: z
    .array(
      z.object({
        nobreakadsClientId: z.string().trim().max(64).optional(),
        cliente: z.string().trim().min(1).max(200),
        plataforma: z.enum(["META", "GOOGLE", "GERAL"]).default("GERAL"),
        prioridade: z.enum(["ALTA", "MEDIA", "BAIXA"]).default("MEDIA"),
        categoria: z.enum(CATEGORIAS).catch("OUTRO"),
        titulo: z.string().trim().min(1).max(300),
        detalhe: z.string().trim().max(3000).optional(),
        // Ação malformada é descartada sem derrubar a sugestão.
        acao: acaoSchema.optional().catch(undefined),
      })
    )
    .max(300),
});

export type AnaliseEntrada = z.infer<typeof analiseSchema>;

// Grava a análise. Repetir a mesma rodadaId não duplica. Sugestões pendentes
// de análises anteriores viram SUBSTITUIDA (a nova rodada é a vigente).
export async function registrarAnalise(dados: AnaliseEntrada) {
  const existente = await prisma.gestorAnalise.findUnique({
    where: { rodadaId: dados.rodadaId },
    select: { id: true, _count: { select: { sugestoes: true } } },
  });
  if (existente)
    return { analiseId: existente.id, sugestoes: existente._count.sugestoes, duplicada: true, semCliente: [] as string[] };

  // Casa cada sugestão com um cliente do CRM: id do NoBreakAds, depois nome.
  const clientes = await prisma.client.findMany({
    select: { id: true, nomeRazaoSocial: true, nobreakAdsClientId: true },
  });
  const porNb = new Map(
    clientes.filter((c) => c.nobreakAdsClientId).map((c) => [c.nobreakAdsClientId!, c])
  );
  const porNome = new Map(clientes.map((c) => [normalizarNome(c.nomeRazaoSocial), c]));

  const vincular = new Map<string, string>(); // clientId → nobreakAdsClientId
  const semCliente = new Set<string>();
  const linhas = dados.sugestoes.map((s) => {
    let c = s.nobreakadsClientId ? porNb.get(s.nobreakadsClientId) : undefined;
    if (!c) {
      c = porNome.get(normalizarNome(s.cliente));
      if (c && s.nobreakadsClientId && !c.nobreakAdsClientId)
        vincular.set(c.id, s.nobreakadsClientId);
    }
    if (!c) semCliente.add(s.cliente);
    return {
      clientId: c?.id ?? null,
      clienteNome: s.cliente,
      plataforma: s.plataforma,
      prioridade: s.prioridade,
      categoria: s.categoria,
      titulo: s.titulo,
      detalhe: s.detalhe || null,
      acao: (s.acao ?? undefined) as Prisma.InputJsonValue | undefined,
    };
  });

  const analise = await prisma.$transaction(async (tx) => {
    // Só as da análise diária: as de auditoria e os alertas do monitor
    // (que têm controleId) são atualizados pelas próprias rotinas.
    await tx.gestorSugestao.updateMany({
      where: { status: "PENDENTE", auditoriaId: null, controleId: null },
      data: { status: "SUBSTITUIDA" },
    });
    const a = await tx.gestorAnalise.create({
      data: {
        rodadaId: dados.rodadaId,
        resumo: dados.resumo || null,
        rodadaEm: dados.rodadaEm ? new Date(dados.rodadaEm) : new Date(),
        sugestoes: { create: linhas },
      },
    });
    // Aproveita para gravar o vínculo com o NoBreakAds achado pelo nome.
    for (const [clientId, nbId] of vincular)
      await tx.client.update({
        where: { id: clientId },
        data: { nobreakAdsClientId: nbId },
      });
    return a;
  });

  // Sugestão de criativo NOVO (sem ação de pausar/ativar) vira pedido para o
  // agente Criativos (um aberto por cliente; o dono pode desligar no perfil).
  try {
    const novos = await prisma.gestorSugestao.findMany({
      where: { analiseId: analise.id, categoria: "CRIATIVO", acao: { equals: Prisma.DbNull }, clientId: { not: null } },
      select: { id: true, clientId: true, titulo: true, detalhe: true },
    });
    const { pedidoAutomatico } = await import("@/lib/criativos");
    for (const s of novos)
      await pedidoAutomatico(s.clientId, "GESTOR", `${s.titulo}${s.detalhe ? `\n${s.detalhe}` : ""}`, s.id);
  } catch (e) {
    console.error("pedido de criativo automático", e);
  }

  return {
    analiseId: analise.id,
    sugestoes: linhas.length,
    duplicada: false,
    semCliente: [...semCliente],
  };
}

// Campos que as telas usam para mostrar uma sugestão.
export const selectSugestao = {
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
  acao: true,
  execucao: true,
  aplicadaEm: true,
  auditoriaId: true,
  intervencao: { select: { veredito: true, status: true, d3: true } },
  notas: {
    orderBy: { criadoEm: "asc" },
    select: { id: true, texto: true, geral: true, criadoEm: true, autor: { select: { nome: true } } },
  },
  client: { select: { nobreakAdsClientId: true } },
} as const;

// Link "Conversar no Claude": abre o claude.ai numa conversa nova com a
// sugestão e o contexto já escritos. Usa a assinatura e o conector do
// NoBreakAds do próprio usuário; nada passa pelo CRM.
const MAX_PROMPT = 3500;

export function linkConversaClaude(s: {
  clienteNome: string;
  plataforma: string;
  categoria: string;
  prioridade: string;
  titulo: string;
  detalhe: string | null;
  acao?: unknown;
  notas?: { texto: string; geral: boolean }[];
  client?: { nobreakAdsClientId: string | null } | null;
}): string {
  const acao = acaoSchema.safeParse(s.acao);
  const linhas = [
    "Quero conversar sobre esta sugestão do Gestor de tráfego IA da Focus Digital.",
    "Use o conector do NoBreakAds só para CONSULTAR os dados reais. Não altere, pause, ative nem crie nada nas contas: as mudanças eu aplico pelo CRM.",
    "",
    `Cliente: ${s.clienteNome}${s.client?.nobreakAdsClientId ? ` (id no NoBreakAds: ${s.client.nobreakAdsClientId})` : ""}`,
    `Plataforma: ${s.plataforma} · Categoria: ${s.categoria} · Prioridade: ${s.prioridade}`,
    `Sugestão: ${s.titulo}`,
  ];
  if (s.detalhe) linhas.push(`Detalhe: ${s.detalhe.slice(0, 1200)}`);
  if (acao.success) {
    const a = acao.data;
    linhas.push(
      `Ação preparada no CRM: ${descreverAcao(a)} (${a.plataforma}, nível ${a.nivel}, id ${a.objetoId}, account_id ${a.accountId})`
    );
  }
  if (s.notas?.length) {
    linhas.push("", "Minhas notas sobre esta sugestão:");
    for (const n of s.notas) linhas.push(`- ${n.texto.slice(0, 300)}${n.geral ? " (vale para todos os clientes)" : ""}`);
  }
  linhas.push(
    "",
    "Regras: compare o anúncio com ele mesmo no tempo, depois com o conjunto e depois com a campanha — nunca com a média da conta. Só compare resultados do mesmo tipo.",
    "",
    "Comece conferindo os números atuais e me diga se a sugestão continua válida. No fim, me dê em 1–2 frases uma nota para eu salvar no CRM, para o gestor aprender."
  );
  const prompt = linhas.join("\n").slice(0, MAX_PROMPT);
  return `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;
}

// Texto curto do botão/ação, sem consultar a plataforma.
export function descreverAcao(a: Acao): string {
  const nivel: Record<string, [string, string]> = {
    campaign: ["campanha", "campanhas"],
    adset: ["conjunto", "conjuntos"],
    ad: ["anúncio", "anúncios"],
    ad_group: ["grupo de anúncios", "grupos de anúncios"],
  };
  const [sing, plural] = nivel[a.nivel] ?? [a.nivel, a.nivel];
  const fem = a.nivel === "campaign";
  const alvos = alvosDe(a);
  const nomes = alvos.map((x) => `"${x.nome ?? x.id}"`);
  const alvo =
    alvos.length > 1
      ? `${alvos.length} ${plural} (${nomes.join(", ")})`
      : `${sing}${a.objetoNome ? ` "${a.objetoNome}"` : ""}`;
  const brl = (c: number) =>
    (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  switch (a.tipo) {
    case "PAUSAR":
      return `Pausar ${alvo}`;
    case "ATIVAR":
      return `Ativar ${alvo}`;
    case "ORCAMENTO":
      return alvos.length > 1
        ? `Orçamento diário de ${alvo}: ${alvos.map((x) => brl(x.novo!)).join(", ")}`
        : `Orçamento diário ${fem ? "da" : "do"} ${alvo} para ${brl(a.novoOrcamentoDiarioCentavos)}`;
    case "NEGATIVAR": {
      const termos =
        a.termos.length === 1 ? `"${a.termos[0].texto}"` : `${a.termos.length} termos`;
      return alvos.length > 1
        ? `Negativar ${termos} em ${alvo}`
        : `Negativar ${termos} ${fem ? "na" : "no"} ${alvo}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Aprendizado: as notas do dono nas sugestões viram orientação para as
// próximas análises. A tarefa agendada busca isto antes de analisar.
// ---------------------------------------------------------------------------
const DIAS_APRENDIZADO = 365;

export async function listarAprendizados() {
  const desde = new Date(Date.now() - DIAS_APRENDIZADO * 86_400_000);
  const [notas, descartadas] = await Promise.all([
    prisma.gestorNota.findMany({
      where: { criadoEm: { gte: desde } },
      orderBy: { criadoEm: "desc" },
      take: 300,
      select: {
        texto: true,
        geral: true,
        criadoEm: true,
        sugestao: {
          select: {
            clienteNome: true,
            plataforma: true,
            categoria: true,
            titulo: true,
            detalhe: true,
            status: true,
            aplicadaEm: true,
            client: { select: { nomeRazaoSocial: true, nobreakAdsClientId: true } },
          },
        },
      },
    }),
    // Descartadas sem nota também ensinam (o dono não quis seguir).
    prisma.gestorSugestao.findMany({
      where: { status: "DESCARTADA", resolvidoEm: { gte: new Date(Date.now() - 90 * 86_400_000) }, notas: { none: {} } },
      orderBy: { resolvidoEm: "desc" },
      take: 100,
      select: {
        clienteNome: true,
        plataforma: true,
        categoria: true,
        titulo: true,
        resolvidoEm: true,
        client: { select: { nobreakAdsClientId: true } },
      },
    }),
  ]);

  const statusDe = (s: { status: string; aplicadaEm: Date | null }) =>
    s.aplicadaEm ? "APLICADA" : s.status;

  return {
    instrucao:
      "Notas escritas pelo dono da agência sobre sugestões anteriores. Siga-as nas próximas análises: notas 'geral' valem para todos os clientes; as demais, só para o cliente indicado. As mais recentes prevalecem.",
    notas: notas.map((n) => ({
      em: n.criadoEm.toISOString().slice(0, 10),
      escopo: n.geral ? "geral" : "cliente",
      cliente: n.sugestao.client?.nomeRazaoSocial ?? n.sugestao.clienteNome,
      nobreakadsClientId: n.sugestao.client?.nobreakAdsClientId ?? null,
      plataforma: n.sugestao.plataforma,
      categoria: n.sugestao.categoria,
      sugestao: n.sugestao.titulo,
      detalheDaSugestao: n.sugestao.detalhe?.slice(0, 400) ?? null,
      statusDaSugestao: statusDe(n.sugestao),
      nota: n.texto,
    })),
    descartadasSemNota: descartadas.map((d) => ({
      em: d.resolvidoEm?.toISOString().slice(0, 10) ?? null,
      cliente: d.clienteNome,
      nobreakadsClientId: d.client?.nobreakAdsClientId ?? null,
      plataforma: d.plataforma,
      categoria: d.categoria,
      sugestao: d.titulo,
    })),
  };
}

// ---------------------------------------------------------------------------
// Ações para sugestões que vieram sem ação (ex.: análises anteriores ao botão
// Aplicar). Só acrescenta a ação: aplicar continua sendo clique + confirmação
// do usuário no CRM.
// ---------------------------------------------------------------------------
export async function listarPendentesParaAcao() {
  const s = await prisma.gestorSugestao.findMany({
    where: { status: "PENDENTE" },
    orderBy: [{ clienteNome: "asc" }, { criadoEm: "asc" }],
    select: {
      id: true,
      clienteNome: true,
      plataforma: true,
      categoria: true,
      prioridade: true,
      titulo: true,
      detalhe: true,
      acao: true,
      criadoEm: true,
      client: { select: { nobreakAdsClientId: true } },
    },
  });
  return s.map((x) => ({
    id: x.id,
    cliente: x.clienteNome,
    nobreakadsClientId: x.client?.nobreakAdsClientId ?? null,
    plataforma: x.plataforma,
    categoria: x.categoria,
    prioridade: x.prioridade,
    titulo: x.titulo,
    detalhe: x.detalhe,
    temAcao: x.acao !== null,
    criadoEm: x.criadoEm.toISOString(),
  }));
}

export const acoesSchema = z.object({
  itens: z
    .array(z.object({ id: z.string().trim().min(1).max(64), acao: acaoSchema }))
    .min(1)
    .max(100),
});

// Grava a ação só em sugestão PENDENTE que ainda não tem ação e nunca foi
// preparada/aplicada (não sobrescreve nada).
export async function acrescentarAcoes(itens: z.infer<typeof acoesSchema>["itens"]) {
  const resultado: { id: string; ok: boolean; motivo?: string }[] = [];
  for (const i of itens) {
    const r = await prisma.gestorSugestao.updateMany({
      where: {
        id: i.id,
        status: "PENDENTE",
        acao: { equals: Prisma.DbNull },
        execucao: { equals: Prisma.DbNull },
      },
      data: { acao: i.acao as Prisma.InputJsonValue },
    });
    resultado.push(
      r.count === 1
        ? { id: i.id, ok: true }
        : { id: i.id, ok: false, motivo: "não encontrada, não pendente ou já tem ação" }
    );
  }
  return resultado;
}
