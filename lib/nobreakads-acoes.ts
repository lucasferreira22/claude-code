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
import { alvosDe, type Acao, type Alvo } from "@/lib/gestor-ia";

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

const NIVEL: Record<string, [string, string]> = {
  campaign: ["campanha", "campanhas"],
  adset: ["conjunto", "conjuntos"],
  ad: ["anúncio", "anúncios"],
  ad_group: ["grupo de anúncios", "grupos de anúncios"],
};
const plat = (a: Acao) => (a.plataforma === "META" ? "Meta" : "Google");

function limpar(s: unknown): string | null {
  return typeof s === "string" ? s.replace(/⟦\/?untrusted_data⟧/g, "") : null;
}

// "do conjunto", "da campanha", "no grupo de anúncios"…
function com(prep: "de" | "em", acao: Acao) {
  const fem = acao.nivel === "campaign";
  return prep === "de" ? (fem ? "da" : "do") : fem ? "na" : "no";
}

// Rótulo do(s) alvo(s): 'anúncio "AD4"' ou '2 anúncios'.
function rotulo(acao: Acao, n: number, nome?: string) {
  const [sing, plural] = NIVEL[acao.nivel] ?? [acao.nivel, acao.nivel];
  return n > 1 ? `${n} ${plural}` : `${sing} "${nome}"`;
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
  if (acao.tipo === "ORCAMENTO" && alvosDe(acao).some((a) => !a.novo))
    throw new AcaoInvalida("Falta o novo orçamento de algum item.");
}

function checarOrcamento(nome: string, antes: number | null | undefined, depois: number) {
  if (!antes || antes <= 0)
    throw new AcaoInvalida(
      `"${nome}": não há orçamento diário neste nível (pode estar no conjunto/campanha ou ser vitalício). Ajuste manualmente.`
    );
  if (depois > antes * AUMENTO_MAX)
    throw new AcaoInvalida(
      `"${nome}": aumento acima do limite de 30% por vez (${brl(antes)} → ${brl(depois)}). Ajuste manualmente se for o caso.`
    );
  if (depois < antes * REDUCAO_MAX)
    throw new AcaoInvalida(
      `"${nome}": redução acima de 50% (${brl(antes)} → ${brl(depois)}). Ajuste manualmente se for o caso.`
    );
}

const sinal = (v: number) => (v >= 0 ? "+" : "");

type ObjMeta = {
  id?: string;
  found?: boolean;
  name?: string;
  effective_status?: string;
  daily_budget_cents?: number | null;
};

// Lê todos os alvos de uma vez; nome lido da plataforma (sem marcadores).
async function lerMeta(s: SessaoMcp, acao: Acao, alvos: Alvo[]): Promise<Map<string, ObjMeta>> {
  const r = await s.chamar<{ items?: ObjMeta[] }>("adsmgr_get_objects", {
    account_id: acao.accountId,
    level: acao.nivel,
    ids: alvos.map((a) => a.id),
  });
  const m = new Map<string, ObjMeta>();
  (r?.items ?? []).forEach((o, i) => {
    const id = o.id ?? alvos[i]?.id;
    if (id && o.found !== false) m.set(id, { ...o, name: limpar(o.name) ?? undefined });
  });
  const faltam = alvos.filter((a) => !m.has(a.id));
  if (faltam.length)
    throw new AcaoInvalida(
      `Não encontrado na conta do Meta: ${faltam.map((a) => a.nome ?? a.id).join(", ")}.`
    );
  return m;
}

type ObjGoogle = { id?: string; name?: string; status?: string; budget_id?: string };

async function lerGoogle(
  s: SessaoMcp,
  acao: Acao,
  alvos: Alvo[],
  format: "summary" | "full" = "summary"
): Promise<Map<string, ObjGoogle>> {
  const r = await s.chamar<{ items?: ObjGoogle[] }>("gads_get_objects", {
    account_id: acao.accountId,
    level: acao.nivel,
    ids: alvos.map((a) => a.id),
    format,
  });
  const m = new Map<string, ObjGoogle>();
  for (const o of r?.items ?? []) if (o.id) m.set(String(o.id), { ...o, name: limpar(o.name) ?? undefined });
  const faltam = alvos.filter((a) => !m.has(a.id));
  if (faltam.length)
    throw new AcaoInvalida(
      `Não encontrado na conta do Google: ${faltam.map((a) => a.nome ?? a.id).join(", ")}.`
    );
  return m;
}

type PlanoGoogle = {
  plan_id?: string;
  revision?: number;
  plan_hash?: string;
  confirm_token?: string;
  preflight?: { ok?: boolean; blocking_errors?: unknown[]; warnings?: unknown[] };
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

const juntar = (...a: (string | undefined | null | false)[]) => a.filter(Boolean).join(" ") || undefined;

// Pausar/ativar: separa o que muda do que já está no estado pedido.
function separarStatus(
  acao: Acao,
  alvos: Alvo[],
  statusDe: (id: string) => string | undefined,
  ativo: (st?: string) => boolean
) {
  const pausar = acao.tipo === "PAUSAR";
  const mudam = alvos.filter((a) => (pausar ? ativo(statusDe(a.id)) : !ativo(statusDe(a.id))));
  const ficam = alvos.filter((a) => !mudam.includes(a));
  return { mudam, ficam };
}

export async function prepararAcao(acao: Acao): Promise<Preparo> {
  validarNivel(acao);
  const alvos = alvosDe(acao);
  const s = await abrirSessao();
  const expiraEm = new Date(Date.now() + VALIDADE_MS).toISOString();
  const verbo = acao.tipo === "PAUSAR" ? "Pausar" : "Ativar";
  const depois = acao.tipo === "PAUSAR" ? "PAUSADO" : "ATIVO";

  if (acao.plataforma === "META") {
    const lidos = await lerMeta(s, acao, alvos);
    const nome = (a: Alvo) => lidos.get(a.id)?.name ?? a.nome ?? a.id;

    if (acao.tipo === "PAUSAR" || acao.tipo === "ATIVAR") {
      const { mudam, ficam } = separarStatus(
        acao,
        alvos,
        (id) => lidos.get(id)?.effective_status,
        (st) => st === "ACTIVE"
      );
      if (!mudam.length)
        throw new AcaoInvalida(
          `Nada a fazer: ${ficam
            .map((a) => `"${nome(a)}" (${pt(lidos.get(a.id)?.effective_status)})`)
            .join(", ")} já não ${acao.tipo === "PAUSAR" ? "está ativo" : "está pausado"}.`
        );
      const items = mudam.map((a) => ({
        object_id: a.id,
        level: acao.nivel,
        status: acao.tipo === "PAUSAR" ? "PAUSED" : "ACTIVE",
      }));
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
          titulo: `${verbo} ${rotulo(acao, mudam.length, nome(mudam[0]))} (Meta)`,
          linhas: [
            ...mudam.map((a) => `"${nome(a)}": ${pt(lidos.get(a.id)?.effective_status)} → ${depois}`),
            ...ficam.map((a) => `"${nome(a)}": sem mudança (já está ${pt(lidos.get(a.id)?.effective_status)})`),
          ],
          aviso: acao.tipo === "ATIVAR" ? "Ativar volta a gastar verba." : undefined,
        },
        dados: { modo: "meta_status", items, confirm_token },
        expiraEm,
      };
    }

    if (acao.tipo === "ORCAMENTO") {
      for (const a of alvos) checarOrcamento(nome(a), lidos.get(a.id)?.daily_budget_cents, a.novo!);
      const items = alvos.map((a) => ({
        object_id: a.id,
        level: acao.nivel,
        set: { daily_budget_cents: a.novo! },
      }));
      const r = await s.chamar<{ confirm_token?: string }>("adsmgr_patch_objects", {
        account_id: acao.accountId,
        items,
      });
      if (!r?.confirm_token) throw new Error("O Meta não devolveu a confirmação do orçamento.");
      const dif = alvos.reduce((t, a) => t + a.novo! - lidos.get(a.id)!.daily_budget_cents!, 0);
      return {
        previa: {
          titulo: `Orçamento diário ${alvos.length > 1 ? "de" : com("de", acao)} ${rotulo(acao, alvos.length, nome(alvos[0]))} (Meta)`,
          linhas: [
            ...alvos.map(
              (a) => `${alvos.length > 1 ? `"${nome(a)}": ` : ""}${brl(lidos.get(a.id)!.daily_budget_cents!)}/dia → ${brl(a.novo!)}/dia`
            ),
            `Diferença${alvos.length > 1 ? " total" : ""}: ${sinal(dif)}${brl(dif)}/dia (≈ ${sinal(dif)}${brl(dif * 30)}/mês)`,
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
    const lidos = await lerGoogle(s, acao, alvos);
    const nome = (a: Alvo) => lidos.get(a.id)?.name ?? a.nome ?? a.id;
    const { mudam, ficam } = separarStatus(
      acao,
      alvos,
      (id) => lidos.get(id)?.status,
      (st) => st === "ENABLED"
    );
    if (!mudam.length)
      throw new AcaoInvalida(
        `Nada a fazer: ${ficam
          .map((a) => `"${nome(a)}" (${pt(lidos.get(a.id)?.status)})`)
          .join(", ")} já não ${acao.tipo === "PAUSAR" ? "está ativo" : "está pausado"}.`
      );
    const p = await prepararGoogle(s, acao, [
      {
        op: "set_status",
        items: mudam.map((a) => ({
          resource: acao.nivel,
          id: a.id,
          status: acao.tipo === "PAUSAR" ? "PAUSED" : "ENABLED",
        })),
      },
    ]);
    return {
      previa: {
        titulo: `${verbo} ${rotulo(acao, mudam.length, nome(mudam[0]))} (Google)`,
        linhas: [
          ...mudam.map((a) => `"${nome(a)}": ${pt(lidos.get(a.id)?.status)} → ${depois}`),
          ...ficam.map((a) => `"${nome(a)}": sem mudança (já está ${pt(lidos.get(a.id)?.status)})`),
        ],
        aviso: juntar(acao.tipo === "ATIVAR" && "Ativar volta a gastar verba.", avisosGoogle(p)),
      },
      dados: dadosGoogle(p),
      expiraEm,
    };
  }

  if (acao.tipo === "ORCAMENTO") {
    // Orçamento atual lido do próprio Google: campanha → orçamento.
    const camps = await lerGoogle(s, acao, alvos, "full");
    const nome = (a: Alvo) => camps.get(a.id)?.name ?? a.nome ?? a.id;
    const budgetIds = alvos.map((a) => camps.get(a.id)?.budget_id).filter(Boolean) as string[];
    const r = await s.chamar<{
      items?: { id?: string; amount_cents?: number; shared?: boolean; campaigns_using?: number }[];
    }>("gads_get_objects", { account_id: acao.accountId, level: "budget", ids: budgetIds, format: "full" });
    const budgets = new Map((r?.items ?? []).map((b) => [String(b.id), b]));
    const antes = new Map<string, number>();
    for (const a of alvos) {
      const b = budgets.get(String(camps.get(a.id)?.budget_id));
      if (b?.shared || (b?.campaigns_using ?? 1) > 1)
        throw new AcaoInvalida(
          `"${nome(a)}" usa orçamento compartilhado com outras campanhas. Ajuste manualmente no Google Ads.`
        );
      checarOrcamento(nome(a), b?.amount_cents, a.novo!);
      antes.set(a.id, b!.amount_cents!);
    }
    const p = await prepararGoogle(s, acao, [
      { op: "set_budget", items: alvos.map((a) => ({ campaign_id: a.id, daily_budget_cents: a.novo! })) },
    ]);
    const dif = alvos.reduce((t, a) => t + a.novo! - antes.get(a.id)!, 0);
    return {
      previa: {
        titulo: `Orçamento diário ${alvos.length > 1 ? "de" : com("de", acao)} ${rotulo(acao, alvos.length, nome(alvos[0]))} (Google)`,
        linhas: [
          ...alvos.map(
            (a) => `${alvos.length > 1 ? `"${nome(a)}": ` : ""}${brl(antes.get(a.id)!)}/dia → ${brl(a.novo!)}/dia`
          ),
          `Diferença${alvos.length > 1 ? " total" : ""}: ${sinal(dif)}${brl(dif)}/dia (≈ ${sinal(dif)}${brl(dif * 30)}/mês)`,
        ],
        aviso: avisosGoogle(p),
      },
      dados: dadosGoogle(p),
      expiraEm,
    };
  }

  if (acao.tipo === "NEGATIVAR") {
    const lidos = await lerGoogle(s, acao, alvos);
    const nome = (a: Alvo) => lidos.get(a.id)?.name ?? a.nome ?? a.id;
    const itens = acao.termos.map((t) => ({ text: t.texto, match_type: t.correspondencia }));
    const p = await prepararGoogle(
      s,
      acao,
      alvos.map((a) => ({ op: "add_negatives", level: acao.nivel, target_id: a.id, items: itens }))
    );
    const tipo = { EXACT: "exata", PHRASE: "frase", BROAD: "ampla" } as const;
    return {
      previa: {
        titulo: `Negativar ${acao.termos.length} termo(s) ${alvos.length > 1 ? "em" : com("em", acao)} ${rotulo(acao, alvos.length, nome(alvos[0]))} (Google)`,
        linhas: [
          ...(alvos.length > 1 ? [`Em: ${alvos.map((a) => `"${nome(a)}"`).join(", ")}`] : []),
          ...acao.termos.map((t) => `"${t.texto}" (correspondência ${tipo[t.correspondencia]})`),
        ],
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
