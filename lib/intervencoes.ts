// Ciclo de aprendizado: toda ação aplicada pelo CRM é relida 3 e 7 dias
// depois. Compara a janela FECHADA depois da mudança com uma janela de mesmo
// tamanho antes dela, no escopo onde o efeito aparece (o conjunto de um
// anúncio, a campanha de um conjunto, a própria campanha). O veredito é
// calculado em código, com amostra mínima, e alimenta o placar das
// recomendações. É correlação, não prova: o texto sempre diz isso.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { acaoSchema, type Acao } from "@/lib/gestor-ia";
import { abrirSessao, type SessaoMcp } from "@/lib/nobreakads";

export const VEREDITO_LABEL: Record<string, string> = {
  MELHOROU: "Melhorou",
  PIOROU: "Piorou",
  ESTAVEL: "Estável",
  INCONCLUSIVO: "Inconclusivo",
};
// Mínimo de resultados em cada janela para dar veredito (abaixo disso a
// variação é ruído).
export const MIN_RESULTADOS = 5;
// Variação do custo por resultado que conta como mudança real.
export const LIMIAR_CPR = 0.1;

export type Metricas = {
  gasto: number;
  impressoes: number | null;
  resultados: number | null;
  custoPorResultado: number | null;
  ctr: number | null;
  cpm: number | null;
  frequencia: number | null;
};
export type Escopo = { nivel: "adset" | "campaign" | "ad_group" | "conta"; id?: string; nome?: string };
export type Leitura = {
  dias: number;
  antes: { de: string; ate: string; m: Metricas };
  depois: { de: string; ate: string; m: Metricas };
  veredito: string;
  motivo: string;
  variacao: { custoPorResultado: number | null; resultadosPorDia: number | null; gastoPorDia: number | null };
  lidoEm: string;
};

// ---------------------------------------------------------------------------
// Datas (dia civil de São Paulo)
// ---------------------------------------------------------------------------
export function diaSP(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function somarDias(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Janelas: antes = N dias que terminam na véspera; depois = N dias a partir
// do dia seguinte. A leitura só acontece quando o "depois" já fechou.
export function janelas(aplicadaEm: Date, dias: number) {
  const d = diaSP(aplicadaEm);
  return {
    antes: { de: somarDias(d, -dias), ate: somarDias(d, -1) },
    depois: { de: somarDias(d, 1), ate: somarDias(d, dias) },
    prontaEm: somarDias(d, dias + 1),
  };
}

// ---------------------------------------------------------------------------
// Veredito (puro, testável)
// ---------------------------------------------------------------------------
const pct = (a: number, b: number) => (b === 0 ? null : (a - b) / b);

export function calcularVeredito(tipoAcao: string, antes: Metricas, depois: Metricas, dias: number) {
  const ra = antes.resultados ?? 0;
  const rd = depois.resultados ?? 0;
  const cprA = ra > 0 ? antes.gasto / ra : null;
  const cprD = rd > 0 ? depois.gasto / rd : null;
  const variacao = {
    custoPorResultado: cprA != null && cprD != null ? pct(cprD, cprA) : null,
    resultadosPorDia: pct(rd / dias, ra / dias),
    gastoPorDia: pct(depois.gasto / dias, antes.gasto / dias),
  };
  const fmt = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`);
  const resumo = `custo por resultado ${fmt(variacao.custoPorResultado)}, resultados/dia ${fmt(variacao.resultadosPorDia)}, gasto/dia ${fmt(variacao.gastoPorDia)}`;
  if (depois.gasto === 0 && antes.gasto === 0)
    return { veredito: "INCONCLUSIVO", motivo: "Sem gasto nas duas janelas.", variacao };
  if (depois.gasto === 0) return { veredito: "INCONCLUSIVO", motivo: "Sem entrega depois da mudança no escopo medido.", variacao };
  if (ra < MIN_RESULTADOS || rd < MIN_RESULTADOS)
    return {
      veredito: "INCONCLUSIVO",
      motivo: `Amostra pequena (${ra} resultado(s) antes e ${rd} depois; mínimo ${MIN_RESULTADOS} em cada janela). ${resumo}.`,
      variacao,
    };
  const dc = variacao.custoPorResultado!;
  const dr = variacao.resultadosPorDia ?? 0;
  let veredito: string;
  if (tipoAcao === "ORCAMENTO" && dr >= LIMIAR_CPR && dc < 0.15) veredito = "MELHOROU"; // escalou sem encarecer muito
  else if (dc <= -LIMIAR_CPR) veredito = "MELHOROU";
  else if (dc >= LIMIAR_CPR && !(tipoAcao === "ORCAMENTO" && dr >= dc)) veredito = "PIOROU";
  else veredito = "ESTAVEL";
  return { veredito, motivo: `${VEREDITO_LABEL[veredito]}: ${resumo}. Correlação com a mudança, não prova.`, variacao };
}

// ---------------------------------------------------------------------------
// Leitura no NoBreakAds
// ---------------------------------------------------------------------------
type LinhaMeta = { id: string; campaign_id?: string; adset_id?: string; spend?: number | null; impressions?: number | null; results?: number | null };
type InsMeta = {
  rows?: LinhaMeta[];
  totals?: { spend?: number | null; impressions?: number | null; results?: number | null; ctr?: number | null; cpm?: number | null; frequency?: number | null };
};
type ItemGoogle = { id?: string; campaign_id?: string; metrics?: Record<string, number | null> };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const soma = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((t, x) => t + x, 0) : null;
};

async function metaInsights(s: SessaoMcp, accountId: string, level: string, since: string, until: string, nodeId?: string) {
  return s.chamar<InsMeta>("adsmgr_get_insights", {
    account_id: accountId,
    level,
    since,
    until,
    limit: 50,
    ...(nodeId ? { node_id: nodeId } : {}),
  });
}

function metricasMeta(r: InsMeta): Metricas {
  const t = r.totals ?? {};
  const rows = r.rows ?? [];
  const gasto = num(t.spend) ?? soma(rows.map((x) => x.spend)) ?? 0;
  const resultados = num(t.results) ?? soma(rows.map((x) => x.results));
  return {
    gasto,
    impressoes: num(t.impressions) ?? soma(rows.map((x) => x.impressions)),
    resultados,
    custoPorResultado: resultados ? gasto / resultados : null,
    ctr: num(t.ctr),
    cpm: num(t.cpm),
    frequencia: num(t.frequency),
  };
}

function metricasGoogle(it: ItemGoogle | undefined): Metricas {
  const m = it?.metrics ?? {};
  const gasto = (num(m.cost_cents) ?? 0) / 100;
  const resultados = num(m.conversions);
  const ctr = num(m.ctr);
  return {
    gasto,
    impressoes: num(m.impressions),
    resultados,
    custoPorResultado: resultados ? gasto / resultados : null,
    ctr: ctr == null ? null : ctr * 100,
    cpm: null,
    frequencia: null,
  };
}

// Onde medir: o "pai" do objeto (o efeito de pausar um anúncio aparece no
// conjunto dele) ou a própria campanha. Objetos de pais diferentes → conta.
export async function resolverEscopo(s: SessaoMcp, i: { plataforma: string; nivel: string; accountId: string; objetoIds: string[]; aplicadaEm: Date }): Promise<Escopo> {
  const ate = somarDias(diaSP(i.aplicadaEm), -1);
  const de = somarDias(ate, -29);
  if (i.plataforma === "META") {
    if (i.nivel === "campaign") return i.objetoIds.length === 1 ? { nivel: "campaign", id: i.objetoIds[0] } : { nivel: "conta" };
    const r = await metaInsights(s, i.accountId, i.nivel, de, ate);
    const linhas = (r.rows ?? []).filter((x) => i.objetoIds.includes(x.id));
    const pais = new Set(linhas.map((x) => (i.nivel === "ad" ? x.adset_id : x.campaign_id)).filter(Boolean));
    if (linhas.length && pais.size === 1) return { nivel: i.nivel === "ad" ? "adset" : "campaign", id: [...pais][0]! };
    return { nivel: "conta" };
  }
  if (i.nivel === "campaign") return i.objetoIds.length === 1 ? { nivel: "campaign", id: i.objetoIds[0] } : { nivel: "conta" };
  // Grupo de anúncios: mede a campanha dele, se a plataforma informar.
  const r = await s.chamar<{ items?: ItemGoogle[] }>("gads_get_insights", {
    account_id: i.accountId,
    report: "ad_group",
    ad_group_id: i.objetoIds[0],
    since: de,
    until: ate,
    limit: 1,
  });
  const camp = r.items?.[0]?.campaign_id;
  if (camp && i.objetoIds.length === 1) return { nivel: "campaign", id: String(camp) };
  return i.objetoIds.length === 1 ? { nivel: "ad_group", id: i.objetoIds[0] } : { nivel: "conta" };
}

export async function lerMetricas(s: SessaoMcp, plataforma: string, accountId: string, escopo: Escopo, de: string, ate: string): Promise<Metricas> {
  if (plataforma === "META") {
    if (escopo.nivel === "adset") return metricasMeta(await metaInsights(s, accountId, "ad", de, ate, escopo.id));
    if (escopo.nivel === "campaign") return metricasMeta(await metaInsights(s, accountId, "adset", de, ate, escopo.id));
    return metricasMeta(await metaInsights(s, accountId, "campaign", de, ate));
  }
  const args: Record<string, unknown> = { account_id: accountId, since: de, until: ate, limit: 1 };
  if (escopo.nivel === "campaign") Object.assign(args, { report: "campaign", campaign_id: escopo.id });
  else if (escopo.nivel === "ad_group") Object.assign(args, { report: "ad_group", ad_group_id: escopo.id });
  else Object.assign(args, { report: "customer" });
  const r = await s.chamar<{ items?: ItemGoogle[] }>("gads_get_insights", args);
  return metricasGoogle(r.items?.[0]);
}

// ---------------------------------------------------------------------------
// Registro e processamento
// ---------------------------------------------------------------------------
function dadosDaAcao(a: Acao) {
  return {
    plataforma: a.plataforma,
    tipoAcao: a.tipo,
    nivel: a.nivel,
    accountId: a.accountId,
    objetoIds: [a.objetoId, ...(a.mais ?? []).map((m) => m.objetoId)],
  };
}

// Chamado quando o Aplicar dá certo. Nunca derruba a aplicação. Devolve se
// criou a intervenção (sugestão sem ação executável não tem o que medir).
export async function registrarIntervencao(sugestaoId: string): Promise<boolean> {
  try {
    const s = await prisma.gestorSugestao.findUnique({
      where: { id: sugestaoId },
      select: { id: true, clientId: true, acao: true, aplicadaEm: true, intervencao: { select: { id: true } } },
    });
    if (!s?.aplicadaEm || s.intervencao) return false;
    const a = acaoSchema.safeParse(s.acao);
    if (!a.success) return false;
    await prisma.intervencao.create({ data: { sugestaoId: s.id, clientId: s.clientId, aplicadaEm: s.aplicadaEm, ...dadosDaAcao(a.data) } });
    return true;
  } catch (e) {
    console.error("[intervencao] registrar", e);
    return false;
  }
}

// Aplicações anteriores a este recurso (últimos 60 dias) também entram.
async function sincronizarAplicadas() {
  const desde = new Date(Date.now() - 60 * 86_400_000);
  const sem = await prisma.gestorSugestao.findMany({
    where: { aplicadaEm: { gte: desde }, intervencao: null, NOT: { acao: { equals: Prisma.DbNull } } },
    select: { id: true },
  });
  let criadas = 0;
  for (const s of sem) if (await registrarIntervencao(s.id)) criadas++;
  return criadas;
}

const MAX_TENTATIVAS = 5;

export async function processarReleituras(opcoes: { agora?: Date; tempoMaxMs?: number; limite?: number; sessao?: SessaoMcp } = {}) {
  const inicio = Date.now();
  const tempoMax = opcoes.tempoMaxMs ?? 45_000;
  const hoje = diaSP(opcoes.agora ?? new Date());
  const novas = await sincronizarAplicadas();
  const pendentes = await prisma.intervencao.findMany({
    where: { status: "AGUARDANDO" },
    orderBy: { aplicadaEm: "asc" },
    take: opcoes.limite ?? 30,
  });
  const vencidas = pendentes.filter((i) => {
    const j3 = janelas(i.aplicadaEm, 3);
    const j7 = janelas(i.aplicadaEm, 7);
    return (!i.d3 && hoje >= j3.prontaEm) || (!i.d7 && hoje >= j7.prontaEm);
  });
  const resumo = { novas, lidas: 0, concluidas: 0, erros: 0, aguardando: pendentes.length - vencidas.length, semTempo: 0 };
  if (!vencidas.length) return resumo;

  let s = opcoes.sessao;
  if (!s) s = await abrirSessao();
  for (const i of vencidas) {
    if (Date.now() - inicio > tempoMax) {
      resumo.semTempo++;
      continue;
    }
    try {
      let escopo = (i.escopo as Escopo | null) ?? null;
      if (!escopo) escopo = await resolverEscopo(s, i);
      const dados: Prisma.IntervencaoUpdateInput = { escopo: escopo as Prisma.InputJsonValue, erro: null };
      for (const dias of [3, 7] as const) {
        const campo = dias === 3 ? "d3" : "d7";
        const j = janelas(i.aplicadaEm, dias);
        if (i[campo] || hoje < j.prontaEm) continue;
        const [antes, depois] = await Promise.all([
          lerMetricas(s, i.plataforma, i.accountId, escopo, j.antes.de, j.antes.ate),
          lerMetricas(s, i.plataforma, i.accountId, escopo, j.depois.de, j.depois.ate),
        ]);
        const v = calcularVeredito(i.tipoAcao, antes, depois, dias);
        const leitura: Leitura = { dias, antes: { ...j.antes, m: antes }, depois: { ...j.depois, m: depois }, ...v, lidoEm: new Date().toISOString() };
        dados[campo] = leitura as unknown as Prisma.InputJsonValue;
        resumo.lidas++;
        if (dias === 7) {
          dados.veredito = v.veredito;
          dados.status = "CONCLUIDA";
          resumo.concluidas++;
        }
      }
      await prisma.intervencao.update({ where: { id: i.id }, data: dados });
    } catch (e) {
      resumo.erros++;
      const msg = e instanceof Error ? e.message : String(e);
      await prisma.intervencao.update({
        where: { id: i.id },
        data: { tentativas: { increment: 1 }, erro: msg.slice(0, 500), ...(i.tentativas + 1 >= MAX_TENTATIVAS ? { status: "ERRO" } : {}) },
      });
    }
  }
  return resumo;
}

// ---------------------------------------------------------------------------
// Placar: quantas vezes cada tipo de recomendação funcionou
// ---------------------------------------------------------------------------
const NIVEL_LABEL: Record<string, string> = { ad: "anúncio", adset: "conjunto", campaign: "campanha", ad_group: "grupo de anúncios" };
const ACAO_LABEL: Record<string, string> = { PAUSAR: "Pausar", ATIVAR: "Ativar", ORCAMENTO: "Mudar orçamento de", NEGATIVAR: "Negativar termos em" };

export function rotuloRecomendacao(tipoAcao: string, nivel: string, plataforma: string) {
  return `${ACAO_LABEL[tipoAcao] ?? tipoAcao} ${NIVEL_LABEL[nivel] ?? nivel} (${plataforma === "META" ? "Meta" : "Google"})`;
}

export async function placar(clientId?: string) {
  const xs = await prisma.intervencao.findMany({
    where: { status: "CONCLUIDA", ...(clientId ? { clientId } : {}) },
    select: { tipoAcao: true, nivel: true, plataforma: true, veredito: true, sugestao: { select: { categoria: true, controleId: true } } },
  });
  const grupos = new Map<string, { chave: string; recomendacao: string; MELHOROU: number; PIOROU: number; ESTAVEL: number; INCONCLUSIVO: number }>();
  for (const x of xs) {
    const chave = `${x.plataforma}:${x.tipoAcao}:${x.nivel}`;
    const g = grupos.get(chave) ?? { chave, recomendacao: rotuloRecomendacao(x.tipoAcao, x.nivel, x.plataforma), MELHOROU: 0, PIOROU: 0, ESTAVEL: 0, INCONCLUSIVO: 0 };
    const v = (x.veredito ?? "INCONCLUSIVO") as "MELHOROU" | "PIOROU" | "ESTAVEL" | "INCONCLUSIVO";
    g[v]++;
    grupos.set(chave, g);
  }
  return [...grupos.values()]
    .map((g) => {
      const conclusivas = g.MELHOROU + g.PIOROU + g.ESTAVEL;
      return { ...g, total: conclusivas + g.INCONCLUSIVO, conclusivas, taxaAcerto: conclusivas ? Math.round((g.MELHOROU / conclusivas) * 100) : null };
    })
    .sort((a, b) => b.total - a.total);
}

// Para o Gestor IA ler antes de cada análise: placar geral e os vereditos
// recentes por cliente (o que funcionou e o que não funcionou).
export async function resultadosParaAprender() {
  const desde = new Date(Date.now() - 120 * 86_400_000);
  const [geral, recentes] = await Promise.all([
    placar(),
    prisma.intervencao.findMany({
      where: { status: "CONCLUIDA", aplicadaEm: { gte: desde } },
      orderBy: { aplicadaEm: "desc" },
      take: 100,
      select: {
        aplicadaEm: true,
        tipoAcao: true,
        nivel: true,
        plataforma: true,
        veredito: true,
        d7: true,
        sugestao: { select: { titulo: true, clienteNome: true, client: { select: { nobreakAdsClientId: true } } } },
      },
    }),
  ]);
  return {
    instrucao:
      "Resultado medido das ações aplicadas (janela de 7 dias depois x 7 antes, no conjunto/campanha afetado). Priorize recomendações com taxa de acerto alta e seja cauteloso com as que pioraram, sobretudo no mesmo cliente. É correlação, não prova.",
    placar: geral,
    recentes: recentes.map((r) => ({
      em: r.aplicadaEm.toISOString().slice(0, 10),
      cliente: r.sugestao.clienteNome,
      nobreakadsClientId: r.sugestao.client?.nobreakAdsClientId ?? null,
      recomendacao: rotuloRecomendacao(r.tipoAcao, r.nivel, r.plataforma),
      sugestao: r.sugestao.titulo,
      veredito: r.veredito,
      motivo: (r.d7 as { motivo?: string } | null)?.motivo ?? null,
    })),
  };
}
