// Monitor diário de campanhas + calibração por cliente.
//
// Limites em três camadas: padrão da skill do playbook (regras-padrao.json)
// → calibrado pelo histórico da própria conta (8 semanas, refeito a cada 30
// dias) → ajuste manual do dono (vale por cima de tudo). O CPA alvo da ficha
// do cliente sempre manda; sem ele, usa o CPA típico calibrado.
//
// Regras com dado disponível no NoBreakAds: CPA acima do alvo, gasto sem
// conversão, frequência, queda de CTR, campanha que parou de entregar e saldo.
// Alertas viram sugestões (categoria ALERTA): repetido atualiza, normalizado sai.
import type { Prisma, PrioridadeSugestao } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { abrirSessao, limparMarcadores, type SessaoMcp } from "@/lib/nobreakads";
import { lerItem } from "@/lib/playbook";
import { diaSP, processarReleituras, somarDias } from "@/lib/intervencoes";

export const SKILL_MONITOR = "trafego-pro-monitor-diario";
const ARQ_REGRAS = "scripts/regras-padrao.json";
export const CALIBRAR_A_CADA_DIAS = 30;
const SEMANAS_CALIBRACAO = 8;

// ---------------------------------------------------------------------------
// Regras e limites
// ---------------------------------------------------------------------------
export type RegrasPadrao = {
  cpa_acima_alvo: { ativa: boolean; limiar_pct: number; critico_pct: number; min_gasto_multiplo_cpa: number };
  gasto_sem_conversao: { ativa: boolean; multiplo_atencao: number; multiplo_critico: number; gasto_minimo_sem_alvo: number };
  frequencia: { ativa: boolean; atencao: number; critico: number; min_impressoes: number };
  queda_ctr: { ativa: boolean; limiar_pct: number; critico_pct: number; min_impressoes_janela: number; min_impressoes_baseline: number };
  saldo_baixo: { ativa: boolean; dias_atencao: number; dias_critico: number };
  sem_entrega: { ativa: boolean; min_gasto_medio_baseline: number };
};

// Usado só se a skill não estiver no playbook (mesmos números do pacote).
const PADRAO_RESERVA: RegrasPadrao = {
  cpa_acima_alvo: { ativa: true, limiar_pct: 30, critico_pct: 60, min_gasto_multiplo_cpa: 2 },
  gasto_sem_conversao: { ativa: true, multiplo_atencao: 2, multiplo_critico: 3, gasto_minimo_sem_alvo: 100 },
  frequencia: { ativa: true, atencao: 3.5, critico: 5, min_impressoes: 2000 },
  queda_ctr: { ativa: true, limiar_pct: 30, critico_pct: 50, min_impressoes_janela: 2000, min_impressoes_baseline: 5000 },
  saldo_baixo: { ativa: true, dias_atencao: 3, dias_critico: 1 },
  sem_entrega: { ativa: true, min_gasto_medio_baseline: 20 },
};

export async function carregarRegras(): Promise<{ regras: RegrasPadrao; versao: number | null }> {
  try {
    const { versao } = await lerItem(SKILL_MONITOR);
    const bruto = versao.arquivos[ARQ_REGRAS];
    const r = bruto ? (JSON.parse(bruto).regras as Partial<RegrasPadrao>) : null;
    if (!r) return { regras: PADRAO_RESERVA, versao: null };
    const regras = { ...PADRAO_RESERVA } as RegrasPadrao;
    for (const k of Object.keys(PADRAO_RESERVA) as (keyof RegrasPadrao)[])
      regras[k] = { ...PADRAO_RESERVA[k], ...(r[k] ?? {}) } as never;
    return { regras, versao: versao.numero };
  } catch {
    return { regras: PADRAO_RESERVA, versao: null };
  }
}

export type CalibracaoPlataforma = {
  semanasComGasto: number;
  gastoDiaMedio: number;
  conversoesDia: number | null;
  cpaTipico?: number;
  cpaLimiarPct?: number;
  cpaCriticoPct?: number;
  freqAtencao?: number;
  freqCritico?: number;
  ctrQuedaPct?: number;
  ctrCriticoPct?: number;
  insuficiente?: string;
};
export type Calibracao = { META?: CalibracaoPlataforma; GOOGLE?: CalibracaoPlataforma; em: string; semanas: number };

export const CAMPOS_MANUAIS = {
  cpa_limiar_pct: "CPA: atenção acima do alvo (%)",
  cpa_critico_pct: "CPA: crítico acima do alvo (%)",
  freq_atencao: "Frequência: atenção",
  freq_critico: "Frequência: crítico",
  ctr_queda_pct: "Queda de CTR: atenção (%)",
  ctr_critico_pct: "Queda de CTR: crítico (%)",
} as const;
export type LimitesManuais = Partial<Record<keyof typeof CAMPOS_MANUAIS, number>>;

type Origem = "padrão" | "calibrado" | "manual" | "meta do cliente";
export type Limite = { valor: number | null; origem: Origem };
export type LimitesEfetivos = {
  cpaAlvo: Limite;
  cpaLimiarPct: Limite;
  cpaCriticoPct: Limite;
  freqAtencao: Limite;
  freqCritico: Limite;
  ctrQuedaPct: Limite;
  ctrCriticoPct: Limite;
};

export function limitesEfetivos(
  r: RegrasPadrao,
  cal: CalibracaoPlataforma | undefined,
  man: LimitesManuais | null | undefined,
  cpaAlvoCliente: number | null
): LimitesEfetivos {
  const camada = (manual: number | undefined, calibrado: number | undefined, padrao: number | null): Limite =>
    manual != null ? { valor: manual, origem: "manual" } : calibrado != null ? { valor: calibrado, origem: "calibrado" } : { valor: padrao, origem: "padrão" };
  const ok = cal && !cal.insuficiente ? cal : undefined;
  // O crítico nunca fica abaixo da atenção (ex.: atenção ajustada à mão acima
  // do crítico calibrado).
  const acima = (critico: Limite, atencao: Limite): Limite =>
    critico.valor != null && atencao.valor != null && critico.valor < atencao.valor ? { valor: atencao.valor, origem: atencao.origem } : critico;
  const cpaLimiarPct = camada(man?.cpa_limiar_pct, ok?.cpaLimiarPct, r.cpa_acima_alvo.limiar_pct);
  const freqAtencao = camada(man?.freq_atencao, ok?.freqAtencao, r.frequencia.atencao);
  const ctrQuedaPct = camada(man?.ctr_queda_pct, ok?.ctrQuedaPct, r.queda_ctr.limiar_pct);
  return {
    cpaAlvo:
      cpaAlvoCliente != null
        ? { valor: cpaAlvoCliente, origem: "meta do cliente" }
        : ok?.cpaTipico != null
          ? { valor: Math.round(ok.cpaTipico * 100) / 100, origem: "calibrado" }
          : { valor: null, origem: "padrão" },
    cpaLimiarPct,
    cpaCriticoPct: acima(camada(man?.cpa_critico_pct, ok?.cpaCriticoPct, r.cpa_acima_alvo.critico_pct), cpaLimiarPct),
    freqAtencao,
    freqCritico: acima(camada(man?.freq_critico, ok?.freqCritico, r.frequencia.critico), freqAtencao),
    ctrQuedaPct,
    ctrCriticoPct: acima(camada(man?.ctr_critico_pct, ok?.ctrCriticoPct, r.queda_ctr.critico_pct), ctrQuedaPct),
  };
}

// ---------------------------------------------------------------------------
// Dados (NoBreakAds)
// ---------------------------------------------------------------------------
export type Campanha = { id: string; nome: string; gasto: number; resultados: number | null; impressoes: number; ctr: number | null; frequencia: number | null };
export type DadosConta = {
  plataforma: "META" | "GOOGLE";
  contaId: string; // id do vínculo
  contaExterna: string; // act_ / customer id
  nome: string;
  janela: Campanha[]; // últimos 3 dias fechados
  base: Campanha[]; // 7 dias antes da janela
  ontem: Campanha[];
  saldo?: { codigo: string; diasRestantes: number | null; saldo: number | null; gastoDiaMedio: number | null; titulo: string } | null;
};

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const nome = (v: unknown) => limparMarcadores(String(v ?? "")).slice(0, 200);

type LinhaMeta = { id: string; name?: string; spend?: number; results?: number | null; impressions?: number; ctr?: number | null; frequency?: number | null };
type ItemGoogle = { id?: string; name?: string; segment?: { date?: string }; metrics?: Record<string, number | null> };

export function janelasMonitor(hoje: string) {
  return {
    janela: { de: somarDias(hoje, -3), ate: somarDias(hoje, -1) },
    base: { de: somarDias(hoje, -10), ate: somarDias(hoje, -4) },
    ontem: { de: somarDias(hoje, -1), ate: somarDias(hoje, -1) },
  };
}

async function campanhasMeta(s: SessaoMcp, conta: string, de: string, ate: string): Promise<Campanha[]> {
  const r = await s.chamar<{ rows?: LinhaMeta[] }>("adsmgr_get_insights", { account_id: conta, level: "campaign", since: de, until: ate, limit: 50 });
  return (r.rows ?? []).map((x) => ({
    id: String(x.id),
    nome: nome(x.name),
    gasto: n(x.spend) ?? 0,
    resultados: n(x.results),
    impressoes: n(x.impressions) ?? 0,
    ctr: n(x.ctr),
    frequencia: n(x.frequency),
  }));
}

async function campanhasGoogle(s: SessaoMcp, conta: string, de: string, ate: string): Promise<Campanha[]> {
  const r = await s.chamar<{ items?: ItemGoogle[] }>("gads_get_insights", { account_id: conta, report: "campaign", since: de, until: ate, limit: 50 });
  return (r.items ?? []).map((x) => {
    const m = x.metrics ?? {};
    const ctr = n(m.ctr);
    return {
      id: String(x.id),
      nome: nome(x.name),
      gasto: (n(m.cost_cents) ?? 0) / 100,
      resultados: n(m.conversions),
      impressoes: n(m.impressions) ?? 0,
      ctr: ctr == null ? null : ctr * 100,
      frequencia: null,
    };
  });
}

type ContaNb = { id: string; ad_account_id: string; ad_account_name?: string; platform: string; integration_is_active?: boolean; selection_eligible?: boolean };

export async function contasDoCliente(s: SessaoMcp, nbClientId: string) {
  const r = await s.chamar<ContaNb[] | { items?: ContaNb[] }>("list_ad_accounts", { clientId: nbClientId });
  const lista = Array.isArray(r) ? r : r.items ?? [];
  return lista
    .filter((c) => (c.platform === "META_ADS" && c.ad_account_id?.startsWith("act_")) || c.platform === "GOOGLE_ADS")
    .filter((c) => c.integration_is_active !== false && c.selection_eligible !== false)
    .map((c) => ({ plataforma: c.platform === "META_ADS" ? ("META" as const) : ("GOOGLE" as const), contaId: c.id, contaExterna: c.ad_account_id, nome: nome(c.ad_account_name) }));
}

type SaldoNb = { clients?: { clientId: string; accounts?: { accountId: string; headlineCode?: string; headline?: string; diasRestantes?: number | null; estimatedDaysLeft?: number | null; balance?: number | null; gastoDiaMedio?: number | null }[] }[] };

export async function saldosPorConta(s: SessaoMcp) {
  const mapa = new Map<string, NonNullable<DadosConta["saldo"]>>();
  try {
    const r = await s.chamar<SaldoNb>("get_account_balance_summary", {});
    for (const c of r.clients ?? [])
      for (const a of c.accounts ?? [])
        mapa.set(`${c.clientId}:${a.accountId}`, {
          codigo: a.headlineCode ?? "",
          diasRestantes: n(a.diasRestantes) ?? n(a.estimatedDaysLeft),
          saldo: n(a.balance),
          gastoDiaMedio: n(a.gastoDiaMedio),
          titulo: nome(a.headline),
        });
  } catch {
    // Saldo é opcional (pode estar desligado para a agência).
  }
  return mapa;
}

export async function coletarConta(s: SessaoMcp, c: { plataforma: "META" | "GOOGLE"; contaId: string; contaExterna: string; nome: string }, hoje: string): Promise<DadosConta> {
  const j = janelasMonitor(hoje);
  const ler = c.plataforma === "META" ? campanhasMeta : campanhasGoogle;
  const [janela, base, ontem] = await Promise.all([
    ler(s, c.contaId, j.janela.de, j.janela.ate),
    ler(s, c.contaId, j.base.de, j.base.ate),
    ler(s, c.contaId, j.ontem.de, j.ontem.ate),
  ]);
  return { ...c, janela, base, ontem };
}

// ---------------------------------------------------------------------------
// Regras (puro, testável)
// ---------------------------------------------------------------------------
export type Alerta = {
  regra: keyof RegrasPadrao;
  prioridade: "P1" | "P2";
  plataforma: "META" | "GOOGLE";
  escopoId: string; // campanha ou conta
  titulo: string;
  detalhe: string;
  exposicao: number; // R$ em risco (gasto da janela/dia)
};

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => `${Math.round(v * 100)}%`;
const um = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export function avaliarConta(d: DadosConta, r: RegrasPadrao, lim: LimitesEfetivos): Alerta[] {
  const out: Alerta[] = [];
  const P = d.plataforma === "META" ? "Meta" : "Google";
  const alvo = lim.cpaAlvo.valor;
  const fonteAlvo = lim.cpaAlvo.origem === "meta do cliente" ? "CPA alvo do cliente" : "CPA típico calibrado";
  const base = new Map(d.base.map((c) => [c.id, c]));
  const ontem = new Map(d.ontem.map((c) => [c.id, c]));

  for (const c of d.janela) {
    const res = c.resultados;
    // CPA acima do alvo (janela de 3 dias, com gasto mínimo)
    if (r.cpa_acima_alvo.ativa && alvo && res && res > 0 && c.gasto >= r.cpa_acima_alvo.min_gasto_multiplo_cpa * alvo) {
      const cpa = c.gasto / res;
      const exc = cpa / alvo - 1;
      const pri = exc >= (lim.cpaCriticoPct.valor ?? 60) / 100 ? "P1" : exc >= (lim.cpaLimiarPct.valor ?? 30) / 100 ? "P2" : null;
      if (pri)
        out.push({
          regra: "cpa_acima_alvo",
          prioridade: pri,
          plataforma: d.plataforma,
          escopoId: c.id,
          titulo: `CPA ${pct(exc)} acima do alvo em "${c.nome}" (${P})`,
          detalhe: `Últimos 3 dias: ${brl(c.gasto)} ÷ ${um(res)} resultados = CPA ${brl(cpa)} contra ${brl(alvo)} (${fonteAlvo}). Limites: atenção +${lim.cpaLimiarPct.valor}%, crítico +${lim.cpaCriticoPct.valor}% (${lim.cpaLimiarPct.origem}).`,
          exposicao: c.gasto,
        });
    }
    // Gasto sem conversão
    if (r.gasto_sem_conversao.ativa && res === 0 && c.gasto > 0) {
      let pri: "P1" | "P2" | null = null;
      let ref = "";
      if (alvo) {
        if (c.gasto >= r.gasto_sem_conversao.multiplo_critico * alvo) pri = "P1";
        else if (c.gasto >= r.gasto_sem_conversao.multiplo_atencao * alvo) pri = "P2";
        ref = `${um(c.gasto / alvo)}× o CPA de ${brl(alvo)} (${fonteAlvo})`;
      } else if (c.gasto >= r.gasto_sem_conversao.gasto_minimo_sem_alvo) {
        pri = "P2";
        ref = `acima de ${brl(r.gasto_sem_conversao.gasto_minimo_sem_alvo)} (sem CPA alvo definido)`;
      }
      if (pri)
        out.push({
          regra: "gasto_sem_conversao",
          prioridade: pri,
          plataforma: d.plataforma,
          escopoId: c.id,
          titulo: `Gasto sem conversão em "${c.nome}" (${P})`,
          detalhe: `Últimos 3 dias: ${brl(c.gasto)} gastos e nenhum resultado — ${ref}. Confira também se o rastreamento está registrando.`,
          exposicao: c.gasto,
        });
    }
    // Frequência (Meta)
    if (r.frequencia.ativa && c.frequencia != null && c.impressoes >= r.frequencia.min_impressoes) {
      const fa = lim.freqAtencao.valor ?? r.frequencia.atencao;
      const fc = lim.freqCritico.valor ?? r.frequencia.critico;
      const pri = c.frequencia >= fc ? "P1" : c.frequencia >= fa ? "P2" : null;
      if (pri)
        out.push({
          regra: "frequencia",
          prioridade: pri,
          plataforma: d.plataforma,
          escopoId: c.id,
          titulo: `Frequência ${um(c.frequencia)} em "${c.nome}" (${P})`,
          detalhe: `Últimos 3 dias: frequência ${um(c.frequencia)} com ${c.impressoes.toLocaleString("pt-BR")} impressões. Limites: atenção ${um(fa)}, crítico ${um(fc)} (${lim.freqAtencao.origem}). Em remarketing a frequência é naturalmente maior.`,
          exposicao: c.gasto,
        });
    }
    // Queda de CTR contra os 7 dias anteriores
    const b = base.get(c.id);
    if (r.queda_ctr.ativa && b && c.ctr != null && b.ctr != null && b.ctr > 0 && c.impressoes >= r.queda_ctr.min_impressoes_janela && b.impressoes >= r.queda_ctr.min_impressoes_baseline) {
      const queda = 1 - c.ctr / b.ctr;
      const pri = queda >= (lim.ctrCriticoPct.valor ?? 50) / 100 ? "P1" : queda >= (lim.ctrQuedaPct.valor ?? 30) / 100 ? "P2" : null;
      if (pri)
        out.push({
          regra: "queda_ctr",
          prioridade: pri,
          plataforma: d.plataforma,
          escopoId: c.id,
          titulo: `CTR caiu ${pct(queda)} em "${c.nome}" (${P})`,
          detalhe: `CTR dos últimos 3 dias ${um(c.ctr)}% contra ${um(b.ctr)}% nos 7 dias anteriores. Limites: atenção −${lim.ctrQuedaPct.valor}%, crítico −${lim.ctrCriticoPct.valor}% (${lim.ctrQuedaPct.origem}). Pode ser fadiga de criativo.`,
          exposicao: c.gasto,
        });
    }
  }
  // Parou de entregar: gastava na base e ontem não gastou
  if (r.sem_entrega.ativa)
    for (const b of d.base) {
      const media = b.gasto / 7;
      if (media >= r.sem_entrega.min_gasto_medio_baseline && (ontem.get(b.id)?.gasto ?? 0) === 0)
        out.push({
          regra: "sem_entrega",
          prioridade: "P2",
          plataforma: d.plataforma,
          escopoId: b.id,
          titulo: `"${b.nome}" parou de entregar (${P})`,
          detalhe: `Gastava em média ${brl(media)}/dia nos 7 dias anteriores e ontem não gastou. Pode ser pausa intencional, reprovação, orçamento ou limite da conta.`,
          exposicao: media,
        });
    }
  // Saldo
  if (r.saldo_baixo.ativa && d.saldo) {
    const sd = d.saldo;
    const gastando = (sd.gastoDiaMedio ?? 0) > 0 || d.base.some((c) => c.gasto > 0);
    const dias = sd.diasRestantes;
    const pri =
      sd.codigo === "NO_FUNDS" || (dias != null && dias <= r.saldo_baixo.dias_critico)
        ? "P1"
        : sd.codigo === "RUNNING_LOW" || (dias != null && dias <= r.saldo_baixo.dias_atencao)
          ? "P2"
          : null;
    if (pri && gastando)
      out.push({
        regra: "saldo_baixo",
        prioridade: pri,
        plataforma: d.plataforma,
        escopoId: d.contaExterna,
        titulo: `${sd.codigo === "NO_FUNDS" ? "Sem saldo" : "Saldo acabando"} na conta ${d.nome || d.contaExterna} (${P})`,
        detalhe: `${sd.titulo || "Saldo baixo"}${sd.saldo != null ? ` · saldo ${brl(sd.saldo)}` : ""}${dias != null ? ` · ${dias} dia(s) restante(s)` : ""}${sd.gastoDiaMedio ? ` · gasto médio ${brl(sd.gastoDiaMedio)}/dia` : ""}. Recarga por Pix/boleto pode levar horas.`,
        exposicao: sd.gastoDiaMedio ?? 0,
      });
  }
  return out.sort((a, b) => (a.prioridade === b.prioridade ? b.exposicao - a.exposicao : a.prioridade === "P1" ? -1 : 1));
}

// ---------------------------------------------------------------------------
// Alertas → sugestões
// ---------------------------------------------------------------------------
export const PREFIXO_ALERTA = "MON:";
const chaveAlerta = (a: Alerta) => `${PREFIXO_ALERTA}${a.regra}:${a.plataforma}:${a.escopoId}`;

export async function sincronizarAlertas(cliente: { id: string; nome: string }, alertas: Alerta[]) {
  const pendentes = await prisma.gestorSugestao.findMany({
    where: { clientId: cliente.id, status: "PENDENTE", controleId: { startsWith: PREFIXO_ALERTA } },
    select: { id: true, controleId: true },
  });
  const porChave = new Map(pendentes.map((p) => [p.controleId!, p.id]));
  const vistos = new Set<string>();
  let novos = 0;
  for (const a of alertas) {
    const chave = chaveAlerta(a);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const dados = {
      prioridade: (a.prioridade === "P1" ? "ALTA" : "MEDIA") as PrioridadeSugestao,
      titulo: `[Monitor] ${a.titulo}`,
      detalhe: `${a.detalhe}\nPrioridade ${a.prioridade} · lido em ${diaSP(new Date())}.`,
    };
    const id = porChave.get(chave);
    if (id) await prisma.gestorSugestao.update({ where: { id }, data: dados });
    else {
      await prisma.gestorSugestao.create({
        data: { ...dados, clientId: cliente.id, clienteNome: cliente.nome, plataforma: a.plataforma, categoria: "ALERTA", controleId: chave },
      });
      novos++;
      // Cansaço de criativo (frequência alta ou CTR caindo) pede peças novas.
      if (a.plataforma === "META" && (a.regra === "frequencia" || a.regra === "queda_ctr")) {
        const { pedidoAutomatico } = await import("@/lib/criativos");
        await pedidoAutomatico(cliente.id, "MONITOR", `${dados.titulo}\n${a.detalhe}`).catch((e) => console.error("pedido de criativo automático", e));
      }
    }
  }
  // O que não disparou hoje normalizou.
  const normalizados = pendentes.filter((p) => !vistos.has(p.controleId!)).map((p) => p.id);
  if (normalizados.length)
    await prisma.gestorSugestao.updateMany({ where: { id: { in: normalizados } }, data: { status: "SUBSTITUIDA", resolvidoEm: new Date() } });
  return { ativos: vistos.size, novos, normalizados: normalizados.length };
}

// ---------------------------------------------------------------------------
// Calibração (8 semanas fechadas)
// ---------------------------------------------------------------------------
type Semana = { gasto: number; resultados: number; impressoes: number; cliques: number | null; ctr: number | null; frequencia: number | null };

const media = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
const cv = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = media(xs);
  if (!m) return 0;
  return Math.sqrt(media(xs.map((x) => (x - m) ** 2))) / m;
};
const p90 = (xs: number[]) => {
  const o = [...xs].sort((a, b) => a - b);
  return o[Math.min(o.length - 1, Math.floor(0.9 * (o.length - 1) + 0.5))];
};
const r1 = (v: number) => Math.round(v * 10) / 10;
const limitar = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

export function calcularCalibracao(semanas: Semana[], r: RegrasPadrao, plataforma: "META" | "GOOGLE"): CalibracaoPlataforma {
  const com = semanas.filter((s) => s.gasto > 0);
  const gasto = semanas.reduce((t, s) => t + s.gasto, 0);
  const res = semanas.reduce((t, s) => t + s.resultados, 0);
  const dias = semanas.length * 7;
  const out: CalibracaoPlataforma = {
    semanasComGasto: com.length,
    gastoDiaMedio: Math.round((gasto / dias) * 100) / 100,
    conversoesDia: res ? r1(res / dias) : null,
  };
  if (com.length < 4) return { ...out, insuficiente: `só ${com.length} semana(s) com gasto (mínimo 4)` };
  if (res < 20) return { ...out, insuficiente: `só ${res} resultado(s) em ${semanas.length} semanas (mínimo 20)` };
  out.cpaTipico = Math.round((gasto / res) * 100) / 100;
  const cpas = com.filter((s) => s.resultados >= 3).map((s) => s.gasto / s.resultados);
  const vCpa = cpas.length >= 3 ? cv(cpas) : 0;
  out.cpaLimiarPct = Math.round(limitar(Math.max(r.cpa_acima_alvo.limiar_pct, 150 * vCpa), r.cpa_acima_alvo.limiar_pct, 80));
  out.cpaCriticoPct = Math.max(r.cpa_acima_alvo.critico_pct, out.cpaLimiarPct + 30);
  if (plataforma === "META") {
    const fs = com.map((s) => s.frequencia).filter((x): x is number => x != null && x > 0);
    if (fs.length >= 3) {
      out.freqAtencao = r1(Math.max(r.frequencia.atencao, 1.2 * p90(fs)));
      out.freqCritico = r1(Math.max(r.frequencia.critico, out.freqAtencao + 1.5));
    }
  }
  const ctrs = com.map((s) => s.ctr).filter((x): x is number => x != null && x > 0);
  if (ctrs.length >= 3) {
    out.ctrQuedaPct = Math.round(limitar(Math.max(r.queda_ctr.limiar_pct, 200 * cv(ctrs)), r.queda_ctr.limiar_pct, 60));
    out.ctrCriticoPct = Math.min(Math.max(r.queda_ctr.critico_pct, out.ctrQuedaPct + 20), 80);
  }
  return out;
}

async function semanasMeta(s: SessaoMcp, conta: string, hoje: string): Promise<Semana[]> {
  const out: Semana[] = [];
  for (let i = 0; i < SEMANAS_CALIBRACAO; i++) {
    const ate = somarDias(hoje, -1 - 7 * i);
    const de = somarDias(ate, -6);
    const r = await s.chamar<{ rows?: LinhaMeta[]; totals?: { spend?: number; results?: number | null; impressions?: number | null; ctr?: number | null; frequency?: number | null } }>(
      "adsmgr_get_insights",
      { account_id: conta, level: "campaign", since: de, until: ate, limit: 50 }
    );
    const t = r.totals ?? {};
    const rows = r.rows ?? [];
    out.push({
      gasto: n(t.spend) ?? rows.reduce((a, x) => a + (n(x.spend) ?? 0), 0),
      resultados: n(t.results) ?? rows.reduce((a, x) => a + (n(x.results) ?? 0), 0),
      impressoes: n(t.impressions) ?? rows.reduce((a, x) => a + (n(x.impressions) ?? 0), 0),
      cliques: null,
      ctr: n(t.ctr),
      frequencia: n(t.frequency),
    });
  }
  return out;
}

async function semanasGoogle(s: SessaoMcp, conta: string, hoje: string): Promise<Semana[]> {
  const ate = somarDias(hoje, -1);
  const de = somarDias(ate, -(7 * SEMANAS_CALIBRACAO - 1));
  const dias = new Map<string, Record<string, number | null>>();
  let cursor: string | undefined;
  for (let pag = 0; pag < 4; pag++) {
    const r = await s.chamar<{ items?: ItemGoogle[]; next_cursor?: string | null }>("gads_get_insights", {
      account_id: conta,
      report: "customer",
      segment: "date",
      since: de,
      until: ate,
      limit: 50,
      ...(cursor ? { cursor } : {}),
    });
    for (const it of r.items ?? []) if (it.segment?.date) dias.set(it.segment.date, it.metrics ?? {});
    if (!r.next_cursor) break;
    cursor = r.next_cursor;
  }
  const out: Semana[] = [];
  for (let i = 0; i < SEMANAS_CALIBRACAO; i++) {
    const fim = somarDias(hoje, -1 - 7 * i);
    let gasto = 0, res = 0, impr = 0, cliq = 0;
    for (let d = 0; d < 7; d++) {
      const m = dias.get(somarDias(fim, -d));
      if (!m) continue;
      gasto += (n(m.cost_cents) ?? 0) / 100;
      res += n(m.conversions) ?? 0;
      impr += n(m.impressions) ?? 0;
      cliq += n(m.clicks) ?? 0;
    }
    out.push({ gasto, resultados: res, impressoes: impr, cliques: cliq, ctr: impr ? (cliq / impr) * 100 : null, frequencia: null });
  }
  return out;
}

export async function calibrarCliente(clientId: string, opts: { sessao?: SessaoMcp; hoje?: string; regras?: RegrasPadrao } = {}) {
  const c = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true, nobreakAdsClientId: true } });
  if (!c.nobreakAdsClientId) throw new Error("Cliente sem vínculo com o NoBreakAds.");
  const s = opts.sessao ?? (await abrirSessao());
  const hoje = opts.hoje ?? diaSP(new Date());
  const regras = opts.regras ?? (await carregarRegras()).regras;
  const contas = await contasDoCliente(s, c.nobreakAdsClientId);
  const porPlat: Record<"META" | "GOOGLE", Semana[][]> = { META: [], GOOGLE: [] };
  for (const conta of contas)
    porPlat[conta.plataforma].push(conta.plataforma === "META" ? await semanasMeta(s, conta.contaId, hoje) : await semanasGoogle(s, conta.contaId, hoje));
  const cal: Calibracao = { em: new Date().toISOString(), semanas: SEMANAS_CALIBRACAO };
  for (const p of ["META", "GOOGLE"] as const) {
    const listas = porPlat[p];
    if (!listas.length) continue;
    // Soma as contas da mesma plataforma semana a semana.
    const somadas: Semana[] = listas[0].map((_, i) => {
      const ws = listas.map((l) => l[i]);
      const impr = ws.reduce((t, w) => t + w.impressoes, 0);
      const ctrPond = impr ? ws.reduce((t, w) => t + (w.ctr ?? 0) * w.impressoes, 0) / impr : null;
      const freqs = ws.map((w) => w.frequencia).filter((x): x is number => x != null);
      return {
        gasto: ws.reduce((t, w) => t + w.gasto, 0),
        resultados: ws.reduce((t, w) => t + w.resultados, 0),
        impressoes: impr,
        cliques: null,
        ctr: ctrPond,
        frequencia: freqs.length ? Math.max(...freqs) : null,
      };
    });
    cal[p] = calcularCalibracao(somadas, regras, p);
  }
  await prisma.client.update({ where: { id: clientId }, data: { calibracao: cal as unknown as Prisma.InputJsonValue, calibradoEm: new Date() } });
  return cal;
}

// ---------------------------------------------------------------------------
// Rotina diária (encadeada)
// ---------------------------------------------------------------------------
export async function clientesMonitorados() {
  return prisma.client.findMany({
    where: { nobreakAdsClientId: { not: null }, stage: { contaComoAtivo: true } },
    orderBy: { id: "asc" },
    select: { id: true, nomeRazaoSocial: true, nobreakAdsClientId: true, cpaAlvo: true, calibracao: true, calibradoEm: true, limitesManuais: true },
  });
}

export async function monitorarCliente(
  c: Awaited<ReturnType<typeof clientesMonitorados>>[number],
  ctx: { sessao: SessaoMcp; hoje: string; regras: RegrasPadrao; saldos: Map<string, NonNullable<DadosConta["saldo"]>> }
) {
  const contas = await contasDoCliente(ctx.sessao, c.nobreakAdsClientId!);
  const cal = (c.calibracao as Calibracao | null) ?? null;
  const alertas: Alerta[] = [];
  for (const conta of contas) {
    const d = await coletarConta(ctx.sessao, conta, ctx.hoje);
    d.saldo = ctx.saldos.get(`${c.nobreakAdsClientId}:${conta.contaExterna}`) ?? null;
    const lim = limitesEfetivos(ctx.regras, cal?.[conta.plataforma], c.limitesManuais as LimitesManuais | null, c.cpaAlvo == null ? null : Number(c.cpaAlvo));
    alertas.push(...avaliarConta(d, ctx.regras, lim));
  }
  const r = await sincronizarAlertas({ id: c.id, nome: c.nomeRazaoSocial }, alertas);
  return { contas: contas.length, ...r };
}

const MAX_CHAMADAS_DIA = 30;

// Alertas ativos agora (contado no banco, não somado por rodada).
const contarAlertas = () => prisma.gestorSugestao.count({ where: { status: "PENDENTE", controleId: { startsWith: PREFIXO_ALERTA } } });
const CALIBRAR_POR_DIA = 3;

export async function rodarDiario(opts: { tempoMaxMs?: number; agora?: Date; sessao?: SessaoMcp } = {}) {
  const inicio = Date.now();
  const tempoMax = opts.tempoMaxMs ?? 45_000;
  const sobra = () => tempoMax - (Date.now() - inicio);
  const hoje = diaSP(opts.agora ?? new Date());
  let exec = await prisma.monitorExecucao.upsert({ where: { dia: hoje }, create: { dia: hoje }, update: {} });
  if (exec.concluidoEm) return { continuar: false, exec };
  if (exec.chamadas >= MAX_CHAMADAS_DIA) return { continuar: false, exec };
  // Trava com prazo: se outra execução está rodando, esta não faz nada.
  const trava = await prisma.monitorExecucao.updateMany({
    where: { id: exec.id, OR: [{ travadoAte: null }, { travadoAte: { lt: new Date() } }] },
    data: { travadoAte: new Date(Date.now() + tempoMax + 20_000), chamadas: { increment: 1 } },
  });
  if (trava.count !== 1) return { continuar: false, ocupado: true, exec };
  try {
    return await rodarComTrava(exec.id, { hoje, sobra, tempoMax, sessao: opts.sessao });
  } finally {
    await prisma.monitorExecucao.update({ where: { id: exec.id }, data: { travadoAte: null } }).catch(() => {});
  }
}

async function rodarComTrava(
  execId: string,
  o: { hoje: string; sobra: () => number; tempoMax: number; sessao?: SessaoMcp }
): Promise<{ continuar: boolean; ocupado?: boolean; exec: Awaited<ReturnType<typeof prisma.monitorExecucao.findUniqueOrThrow>> }> {
  const { hoje, sobra, tempoMax } = o;
  const opts = { sessao: o.sessao };
  let exec = await prisma.monitorExecucao.findUniqueOrThrow({ where: { id: execId } });
  // Folga mínima para começar mais um cliente / uma calibração, proporcional
  // ao tempo da chamada (senão uma chamada curta nunca calibraria).
  const folgaCliente = Math.min(8_000, tempoMax * 0.3);
  const folgaCalibracao = Math.min(15_000, tempoMax * 0.6);
  const erros = ((exec.erros as { cliente: string; erro: string }[] | null) ?? []).slice(-50);

  // 1) Releituras D+3/D+7 (uma vez por dia)
  if (!exec.releituras) {
    let rel: unknown;
    try {
      rel = await processarReleituras({ tempoMaxMs: Math.min(15_000, sobra() - 5_000), sessao: opts.sessao });
    } catch (e) {
      rel = { erro: e instanceof Error ? e.message : String(e) };
    }
    exec = await prisma.monitorExecucao.update({ where: { id: exec.id }, data: { releituras: rel as Prisma.InputJsonValue } });
  }

  let sessao = opts.sessao;
  const conexao = async () => (sessao ??= await abrirSessao());

  // 2) Monitor, cliente a cliente, de onde parou
  const clientes = await clientesMonitorados();
  const faltam = clientes.filter((c) => !exec.cursor || c.id > exec.cursor);
  if (faltam.length) {
    const s = await conexao();
    const { regras } = await carregarRegras();
    const saldos = await saldosPorConta(s);
    for (const c of faltam) {
      if (sobra() < folgaCliente) {
        await prisma.monitorExecucao.update({ where: { id: exec.id }, data: { clientes: clientes.length, erros } });
        return { continuar: true, exec };
      }
      try {
        const r = await monitorarCliente(c, { sessao: s, hoje, regras, saldos });
        void r;
        exec = await prisma.monitorExecucao.update({
          where: { id: exec.id },
          data: { cursor: c.id, processados: { increment: 1 }, alertas: await contarAlertas(), clientes: clientes.length },
        });
      } catch (e) {
        erros.push({ cliente: c.nomeRazaoSocial, erro: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
        exec = await prisma.monitorExecucao.update({ where: { id: exec.id }, data: { cursor: c.id, processados: { increment: 1 }, clientes: clientes.length, erros } });
      }
    }
  }

  // 3) Calibração: alguns clientes por dia, os mais antigos primeiro
  const limite = new Date(Date.now() - CALIBRAR_A_CADA_DIAS * 86_400_000);
  const vencidos = clientes
    .filter((c) => !c.calibradoEm || c.calibradoEm < limite)
    .sort((a, b) => (a.calibradoEm?.getTime() ?? 0) - (b.calibradoEm?.getTime() ?? 0))
    .slice(0, Math.max(0, CALIBRAR_POR_DIA - exec.calibrados));
  if (vencidos.length) {
    const s = await conexao();
    const { regras } = await carregarRegras();
    for (const c of vencidos) {
      if (sobra() < folgaCalibracao) return { continuar: true, exec };
      try {
        await calibrarCliente(c.id, { sessao: s, hoje, regras });
      } catch (e) {
        erros.push({ cliente: c.nomeRazaoSocial, erro: `calibração: ${(e instanceof Error ? e.message : String(e)).slice(0, 250)}` });
        // Marca como tentado hoje para não travar a fila.
        await prisma.client.update({ where: { id: c.id }, data: { calibradoEm: new Date() } });
      }
      exec = await prisma.monitorExecucao.update({ where: { id: exec.id }, data: { calibrados: { increment: 1 }, erros } });
    }
  }

  // 4) Aviso dos alertas novos no WhatsApp (uma vez por rodada)
  if (!exec.whatsapp) {
    if (sobra() < Math.min(12_000, tempoMax * 0.5)) return { continuar: true, exec };
    const { avisarAlertasNovos } = await import("@/lib/monitor-whatsapp");
    await avisarAlertasNovos(exec, conexao);
  }

  exec = await prisma.monitorExecucao.update({
    where: { id: exec.id },
    data: { concluidoEm: new Date(), clientes: clientes.length, erros, alertas: await contarAlertas() },
  });
  return { continuar: false, exec };
}
