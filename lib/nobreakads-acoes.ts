// Aplicação das ações sugeridas pelo gestor IA (botão "Aplicar" no CRM).
// Sempre em dois passos: preparar (lê o estado atual e monta a prévia, sem
// alterar nada) e executar (só depois da confirmação do usuário).
//
// Meta  — pausar: adsmgr_set_status_batch (pausar é imediato, então a prévia
//         é montada com adsmgr_get_objects e a chamada só acontece no confirmar);
//         ativar: adsmgr_set_status_batch em 2 chamadas (confirm_token);
//         orçamento: adsmgr_patch_objects em 2 chamadas (confirm_token).
// Google — gads_prepare_change_set (plano + confirm_token) e
//         gads_commit_change_set (+ gads_get_commit_progress se demorar).
import { randomUUID } from "crypto";
import { abrirSessao, type SessaoMcp } from "@/lib/nobreakads";
import type { Acao } from "@/lib/gestor-ia";

// Trava de segurança: um clique não sobe orçamento mais de 30% nem corta
// mais da metade.
const AUMENTO_MAX = 1.3;
const REDUCAO_MAX = 0.5;
const VALIDADE_MS = 280_000; // tokens do NoBreakAds valem 300s

export type Previa = {
  titulo: string;
  linhas: string[];
  aviso?: string;
};

export type Preparo = {
  previa: Previa;
  dados: Record<string, unknown>;
  expiraEm: string;
};

const brl = (centavos: number) =>
  (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const NIVEL_META: Record<string, string> = { campaign: "campanha", adset: "conjunto", ad: "anúncio" };
const NIVEL_GOOGLE: Record<string, string> = {
  campaign: "campanha",
  ad_group: "grupo de anúncios",
  ad: "anúncio",
};

function nomeObjeto(acao: Acao, nomeLido?: string | null) {
  const nivel = (acao.plataforma === "META" ? NIVEL_META : NIVEL_GOOGLE)[acao.nivel] ?? acao.nivel;
  const nome = nomeLido || acao.objetoNome || acao.objetoId;
  return `${nivel} "${nome}"`;
}

function limpar(s: unknown): string | null {
  return typeof s === "string" ? s.replace(/⟦\/?untrusted_data⟧/g, "") : null;
}

// "do conjunto", "da campanha", "no grupo de anúncios"…
function com(prep: "de" | "em", acao: Acao) {
  const fem = acao.nivel === "campaign";
  return prep === "de" ? (fem ? "da" : "do") : fem ? "na" : "no";
}

const STATUS_PT: Record<string, string> = {
  ACTIVE: "ATIVO",
  ENABLED: "ATIVO",
  PAUSED: "PAUSADO",
  CAMPAIGN_PAUSED: "PAUSADO PELA CAMPANHA",
  ADSET_PAUSED: "PAUSADO PELO CONJUNTO",
  REMOVED: "REMOVIDO",
  ARCHIVED: "ARQUIVADO",
  DELETED: "EXCLUÍDO",
};
const pt = (s?: string) => (s ? STATUS_PT[s] ?? s : "—");

export class AcaoInvalida extends Error {}

function validarNivel(acao: Acao) {
  if (acao.plataforma === "META" && acao.nivel === "ad_group")
    throw new AcaoInvalida("Nível inválido para o Meta.");
  if (acao.plataforma === "GOOGLE" && acao.nivel === "adset")
    throw new AcaoInvalida("Nível inválido para o Google.");
  if (acao.tipo === "ORCAMENTO" && acao.plataforma === "GOOGLE" && acao.nivel !== "campaign")
    throw new AcaoInvalida("No Google, o orçamento é da campanha.");
}

function checarOrcamento(antes: number | null | undefined, depois: number) {
  if (!antes || antes <= 0)
    throw new AcaoInvalida(
      "Não há orçamento diário neste nível (pode estar no conjunto/campanha ou ser vitalício). Ajuste manualmente."
    );
  if (depois > antes * AUMENTO_MAX)
    throw new AcaoInvalida(
      `Aumento acima do limite de 30% por vez (${brl(antes)} → ${brl(depois)}). Ajuste manualmente se for o caso.`
    );
  if (depois < antes * REDUCAO_MAX)
    throw new AcaoInvalida(
      `Redução acima de 50% (${brl(antes)} → ${brl(depois)}). Ajuste manualmente se for o caso.`
    );
}

type ObjMeta = {
  found?: boolean;
  name?: string;
  effective_status?: string;
  daily_budget_cents?: number | null;
};

async function lerMeta(s: SessaoMcp, acao: Acao): Promise<ObjMeta> {
  const r = await s.chamar<{ items?: ObjMeta[] }>("adsmgr_get_objects", {
    account_id: acao.accountId,
    level: acao.nivel,
    ids: [acao.objetoId],
  });
  const o = r?.items?.[0];
  if (!o || o.found === false) throw new AcaoInvalida("Objeto não encontrado na conta do Meta.");
  return { ...o, name: limpar(o.name) ?? undefined };
}

async function lerGoogle(s: SessaoMcp, acao: Acao): Promise<{ name?: string; status?: string }> {
  const r = await s.chamar<{ items?: { name?: string; status?: string }[] }>("gads_get_objects", {
    account_id: acao.accountId,
    level: acao.nivel,
    ids: [acao.objetoId],
    format: "summary",
  });
  const o = r?.items?.[0];
  if (!o) throw new AcaoInvalida("Objeto não encontrado na conta do Google.");
  return { ...o, name: limpar(o.name) ?? undefined };
}

type PlanoGoogle = {
  plan_id?: string;
  revision?: number;
  plan_hash?: string;
  confirm_token?: string;
  preflight?: { ok?: boolean; blocking_errors?: unknown[]; warnings?: unknown[] };
  financial_effect?: {
    campaigns?: {
      name?: string;
      budget_shared?: boolean;
      daily_budget_cents_before?: number | null;
      daily_budget_cents_after?: number | null;
    }[];
    requested_daily_change_cents?: number;
  };
  changes?: { summary?: string }[];
};

async function prepararGoogle(s: SessaoMcp, acao: Acao, ops: object[]) {
  const p = await s.chamar<PlanoGoogle>("gads_prepare_change_set", {
    account_id: acao.accountId,
    ops,
  });
  if (!p?.plan_id || !p.confirm_token || !p.plan_hash)
    throw new Error("O Google não devolveu um plano para confirmar.");
  if (p.preflight && p.preflight.ok === false)
    throw new AcaoInvalida(
      `O Google bloqueou a alteração: ${JSON.stringify(p.preflight.blocking_errors ?? []).slice(0, 300)}`
    );
  return p;
}

// O que o confirmar precisa. A chave de idempotência nasce com o plano e é
// a mesma em qualquer repetição do commit.
function dadosGoogle(p: PlanoGoogle) {
  return {
    modo: "gads",
    plan_id: p.plan_id,
    revision: p.revision ?? 1,
    plan_hash: p.plan_hash,
    confirm_token: p.confirm_token,
    idempotency_key: randomUUID(),
  };
}

function avisosGoogle(p: PlanoGoogle): string | undefined {
  const w = p.preflight?.warnings;
  return w && w.length ? `Avisos do Google: ${limpar(JSON.stringify(w))?.slice(0, 300)}` : undefined;
}

export async function prepararAcao(acao: Acao): Promise<Preparo> {
  validarNivel(acao);
  const s = await abrirSessao();
  const expiraEm = new Date(Date.now() + VALIDADE_MS).toISOString();

  if (acao.plataforma === "META") {
    const atual = await lerMeta(s, acao);
    const alvo = nomeObjeto(acao, atual.name);

    if (acao.tipo === "PAUSAR" || acao.tipo === "ATIVAR") {
      const ativo = atual.effective_status === "ACTIVE";
      if (acao.tipo === "PAUSAR" && !ativo)
        throw new AcaoInvalida(`Nada a fazer: ${alvo} não está ativo(a) agora (status: ${pt(atual.effective_status)}).`);
      if (acao.tipo === "ATIVAR" && ativo) throw new AcaoInvalida(`Nada a fazer: ${alvo} já está ativo(a).`);
      const items = [
        { object_id: acao.objetoId, level: acao.nivel, status: acao.tipo === "PAUSAR" ? "PAUSED" : "ACTIVE" },
      ];
      let confirm_token: string | undefined;
      if (acao.tipo === "ATIVAR") {
        // 1ª chamada só devolve o token (ligar gasta dinheiro).
        const r = await s.chamar<{ confirm_token?: string }>("adsmgr_set_status_batch", {
          account_id: acao.accountId,
          items,
        });
        confirm_token = r?.confirm_token;
        if (!confirm_token) throw new Error("O Meta não devolveu a confirmação para ativar.");
      }
      return {
        previa: {
          titulo: `${acao.tipo === "PAUSAR" ? "Pausar" : "Ativar"} ${alvo} (Meta)`,
          linhas: [
            `Status agora: ${pt(atual.effective_status)}`,
            `Depois: ${acao.tipo === "PAUSAR" ? "PAUSADO" : "ATIVO"}`,
          ],
          aviso: acao.tipo === "ATIVAR" ? "Ativar volta a gastar verba." : undefined,
        },
        dados: { modo: "meta_status", items, confirm_token },
        expiraEm,
      };
    }

    if (acao.tipo === "ORCAMENTO") {
      const antes = atual.daily_budget_cents ?? null;
      checarOrcamento(antes, acao.novoOrcamentoDiarioCentavos);
      const items = [
        { object_id: acao.objetoId, level: acao.nivel, set: { daily_budget_cents: acao.novoOrcamentoDiarioCentavos } },
      ];
      const r = await s.chamar<{ confirm_token?: string }>("adsmgr_patch_objects", {
        account_id: acao.accountId,
        items,
      });
      if (!r?.confirm_token) throw new Error("O Meta não devolveu a confirmação do orçamento.");
      const dif = acao.novoOrcamentoDiarioCentavos - antes!;
      return {
        previa: {
          titulo: `Orçamento diário ${com("de", acao)} ${alvo} (Meta)`,
          linhas: [
            `${brl(antes!)}/dia → ${brl(acao.novoOrcamentoDiarioCentavos)}/dia`,
            `Diferença: ${dif >= 0 ? "+" : ""}${brl(dif)}/dia (≈ ${dif >= 0 ? "+" : ""}${brl(dif * 30)}/mês)`,
          ],
        },
        dados: { modo: "meta_patch", items, confirm_token: r.confirm_token },
        expiraEm,
      };
    }
    throw new AcaoInvalida("Ação não suportada no Meta.");
  }

  // GOOGLE
  if (acao.tipo === "PAUSAR" || acao.tipo === "ATIVAR") {
    const atual = await lerGoogle(s, acao);
    const alvo = nomeObjeto(acao, atual.name);
    const ativo = atual.status === "ENABLED";
    if (acao.tipo === "PAUSAR" && !ativo) throw new AcaoInvalida(`Nada a fazer: ${alvo} não está ativo(a) agora (status: ${pt(atual.status)}).`);
    if (acao.tipo === "ATIVAR" && ativo) throw new AcaoInvalida(`Nada a fazer: ${alvo} já está ativo(a).`);
    const p = await prepararGoogle(s, acao, [
      {
        op: "set_status",
        items: [{ resource: acao.nivel, id: acao.objetoId, status: acao.tipo === "PAUSAR" ? "PAUSED" : "ENABLED" }],
      },
    ]);
    return {
      previa: {
        titulo: `${acao.tipo === "PAUSAR" ? "Pausar" : "Ativar"} ${alvo} (Google)`,
        linhas: [`Status agora: ${pt(atual.status)}`, `Depois: ${acao.tipo === "PAUSAR" ? "PAUSADO" : "ATIVO"}`],
        aviso: [acao.tipo === "ATIVAR" ? "Ativar volta a gastar verba." : null, avisosGoogle(p)]
          .filter(Boolean)
          .join(" ") || undefined,
      },
      dados: dadosGoogle(p),
      expiraEm,
    };
  }

  if (acao.tipo === "ORCAMENTO") {
    const p = await prepararGoogle(s, acao, [
      { op: "set_budget", items: [{ campaign_id: acao.objetoId, daily_budget_cents: acao.novoOrcamentoDiarioCentavos }] },
    ]);
    const camp = p.financial_effect?.campaigns?.[0];
    if (camp?.budget_shared)
      throw new AcaoInvalida(
        "Esta campanha usa orçamento compartilhado com outras. Ajuste manualmente no Google Ads."
      );
    checarOrcamento(camp?.daily_budget_cents_before, acao.novoOrcamentoDiarioCentavos);
    const antes = camp!.daily_budget_cents_before!;
    const dif = acao.novoOrcamentoDiarioCentavos - antes;
    return {
      previa: {
        titulo: `Orçamento diário ${com("de", acao)} ${nomeObjeto(acao, limpar(camp?.name))} (Google)`,
        linhas: [
          `${brl(antes)}/dia → ${brl(acao.novoOrcamentoDiarioCentavos)}/dia`,
          `Diferença: ${dif >= 0 ? "+" : ""}${brl(dif)}/dia (≈ ${dif >= 0 ? "+" : ""}${brl(dif * 30)}/mês)`,
        ],
        aviso: avisosGoogle(p),
      },
      dados: dadosGoogle(p),
      expiraEm,
    };
  }

  if (acao.tipo === "NEGATIVAR") {
    const atual = await lerGoogle(s, acao);
    const p = await prepararGoogle(s, acao, [
      {
        op: "add_negatives",
        level: acao.nivel,
        target_id: acao.objetoId,
        items: acao.termos.map((t) => ({ text: t.texto, match_type: t.correspondencia })),
      },
    ]);
    const tipo = { EXACT: "exata", PHRASE: "frase", BROAD: "ampla" } as const;
    return {
      previa: {
        titulo: `Negativar ${acao.termos.length} termo(s) ${com("em", acao)} ${nomeObjeto(acao, atual.name)} (Google)`,
        linhas: acao.termos.map((t) => `"${t.texto}" (correspondência ${tipo[t.correspondencia]})`),
        aviso: avisosGoogle(p),
      },
      dados: dadosGoogle(p),
      expiraEm,
    };
  }
  throw new AcaoInvalida("Ação não suportada no Google.");
}

// Lê o resultado devolvido pelas tools e decide se deu certo: procura os
// status por item (APPLIED, NOOP, MISMATCH, REJECTED, ERROR) e o estado final
// do commit do Google (DONE, DONE_WITH_ISSUES, FAILED, STALLED).
const RUINS = new Set([
  "MISMATCH",
  "REJECTED",
  "ERROR",
  "FAILED",
  "DONE_WITH_ISSUES",
  "STALLED",
  "CONFIRMATION_REQUIRED",
  "NOT_STARTED",
]);
const CHAVES_STATUS = new Set(["status", "state", "result", "outcome", "item_status"]);

function coletarStatus(v: unknown, saida: string[], prof = 0) {
  if (prof > 6 || v === null || typeof v !== "object") return;
  if (Array.isArray(v)) {
    for (const x of v) coletarStatus(x, saida, prof + 1);
    return;
  }
  for (const [k, x] of Object.entries(v)) {
    if (CHAVES_STATUS.has(k) && typeof x === "string") saida.push(x.toUpperCase());
    else coletarStatus(x, saida, prof + 1);
  }
}

export function avaliar(r: unknown): { ok: boolean; resumo: string } {
  const st: string[] = [];
  coletarStatus(r, st);
  const ruins = [...new Set(st.filter((x) => RUINS.has(x)))];
  if (ruins.length)
    return { ok: false, resumo: `A plataforma não aplicou tudo (${ruins.join(", ")}).` };
  if (st.includes("NOOP") && !st.includes("APPLIED") && !st.includes("DONE"))
    return { ok: true, resumo: "Nada a mudar: a plataforma já estava assim." };
  return { ok: true, resumo: "Alteração aplicada e conferida na plataforma." };
}

const EM_ANDAMENTO = /IN_PROGRESS|RETRY_LATER|QUEUED|RUNNING|WAITING/;

function estado(r: unknown): string {
  const o = (r ?? {}) as { status?: unknown; state?: unknown };
  return String(o.state ?? o.status ?? "").toUpperCase();
}

function ehTimeout(e: unknown) {
  return e instanceof Error && /timeout|aborted/i.test(`${e.name} ${e.message}`);
}

export async function executarAcao(
  acao: Acao,
  dados: Record<string, unknown>
): Promise<{ ok: boolean; resumo: string; bruto: unknown }> {
  const s = await abrirSessao();
  const modo = dados.modo;

  if (modo === "meta_status") {
    const r = await s.chamar("adsmgr_set_status_batch", {
      account_id: acao.accountId,
      items: dados.items,
      ...(dados.confirm_token ? { confirm_token: dados.confirm_token } : {}),
    }, 30_000);
    return { ...avaliar(r), bruto: r };
  }
  if (modo === "meta_patch") {
    const r = await s.chamar("adsmgr_patch_objects", {
      account_id: acao.accountId,
      items: dados.items,
      confirm_token: dados.confirm_token,
    }, 30_000);
    return { ...avaliar(r), bruto: r };
  }
  if (modo === "gads") {
    // Mesma chave em qualquer repetição do mesmo plano (regra do NoBreakAds).
    const idempotency_key = String(dados.idempotency_key ?? randomUUID());
    let r: unknown;
    try {
      r = await s.chamar("gads_commit_change_set", {
        account_id: acao.accountId,
        plan_id: dados.plan_id,
        revision: dados.revision,
        plan_hash: dados.plan_hash,
        confirm_token: dados.confirm_token,
        idempotency_key,
      }, 30_000);
    } catch (e) {
      // Timeout não é falha: segue acompanhando o andamento.
      if (!ehTimeout(e)) throw e;
      r = { state: "RUNNING" };
    }
    for (let i = 0; i < 3 && EM_ANDAMENTO.test(estado(r)); i++) {
      r = await s.chamar("gads_get_commit_progress", {
        account_id: acao.accountId,
        plan_id: dados.plan_id,
        wait_seconds: 10,
      }, 20_000);
    }
    if (EM_ANDAMENTO.test(estado(r)))
      return {
        ok: true,
        resumo: "Alteração enviada; o Google ainda está processando (confira em alguns minutos).",
        bruto: r,
      };
    return { ...avaliar(r), bruto: r };
  }
  throw new Error("Prévia inválida. Gere de novo.");
}

// Mensagem amigável para erros comuns do NoBreakAds.
export function mensagemErro(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/HTTP 401|reconecte|não conectado/i.test(m))
    return "A conexão com o NoBreakAds expirou ou caiu. Reconecte em Integrações.";
  if (/SCOPE|HTTP 403|permiss|unknown tool|tool not found|not found: tool|ferramenta (não|desconhecida)/i.test(m))
    return "A conexão do CRM ainda não tem permissão para alterar campanhas. Clique em Reconectar em Integrações e aprove a permissão de campanhas/anúncios que o NoBreakAds pedir.";
  if (/STALE|409/.test(m)) return "A campanha mudou desde a prévia. Gere a prévia de novo.";
  if (/confirm_token|CONFIRM_TOKEN|expired|expirad/i.test(m)) return "A prévia expirou. Gere de novo.";
  if (/timeout|aborted/i.test(m)) return "O NoBreakAds demorou para responder.";
  return m.slice(0, 300);
}
