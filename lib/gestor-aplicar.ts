// Aplicar a ação de uma sugestão do Gestor IA (prévia → confirmação). Usado
// pelo botão "Aplicar" do CRM e pelo conector do CRM no Claude.
import { registrarIntervencao } from "@/lib/intervencoes";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { acaoSchema } from "@/lib/gestor-ia";
import {
  AcaoInvalida,
  executarAcao,
  mensagemErro,
  prepararAcao,
  type Previa,
} from "@/lib/nobreakads-acoes";

type Execucao = {
  etapa: "PREVIA" | "EXECUTANDO" | "APLICADA" | "FALHOU" | "INCERTA";
  expiraEm?: string;
  dados?: Record<string, unknown>;
  previa?: Previa;
  resumo?: string;
  erro?: string;
  em?: string;
  porId?: string;
  bruto?: unknown;
};

export type PreviaState =
  | { ok: true; previa: Previa; expiraEm: string }
  | { ok: false; erro: string };

export type AplicarState = { ok: boolean; mensagem: string };

async function carregar(id: string) {
  const s = await prisma.gestorSugestao.findUnique({
    where: { id },
    select: { id: true, clientId: true, titulo: true, status: true, acao: true, execucao: true },
  });
  if (!s) return { erro: "Sugestão não encontrada." } as const;
  if (s.status !== "PENDENTE") return { erro: "Esta sugestão não está mais pendente." } as const;
  const acao = acaoSchema.safeParse(s.acao);
  if (!acao.success) return { erro: "Esta sugestão não tem uma ação aplicável." } as const;
  return { s, acao: acao.data, exec: (s.execucao ?? null) as Execucao | null } as const;
}

async function nota(clientId: string | null, conteudo: string) {
  if (!clientId) return;
  await prisma.clientNote
    .create({ data: { clientId, conteudo: `[Gestor IA] ${conteudo}` } })
    .catch(() => {});
}

// Execução que travou no meio (ex.: queda do servidor) libera depois de 5 min.
function emExecucao(exec: Execucao | null) {
  return exec?.etapa === "EXECUTANDO" && exec.em && Date.now() - Date.parse(exec.em) < 5 * 60_000;
}

export async function prepararAcaoSugestao(id: string, userId: string): Promise<PreviaState> {
  const c = await carregar(id);
  if ("erro" in c) return { ok: false, erro: c.erro! };
  if (emExecucao(c.exec)) return { ok: false, erro: "Esta ação já está sendo aplicada." };

  try {
    const p = await prepararAcao(c.acao);
    const execucao: Execucao = {
      etapa: "PREVIA",
      expiraEm: p.expiraEm,
      dados: p.dados,
      previa: p.previa,
      em: new Date().toISOString(),
      porId: userId,
    };
    await prisma.gestorSugestao.update({
      where: { id },
      data: { execucao: execucao as Prisma.InputJsonValue },
    });
    return { ok: true, previa: p.previa, expiraEm: p.expiraEm };
  } catch (e) {
    return { ok: false, erro: e instanceof AcaoInvalida ? e.message : mensagemErro(e) };
  }
}

export async function confirmarAcaoSugestao(id: string, userId: string): Promise<AplicarState> {
  const c = await carregar(id);
  if ("erro" in c) return { ok: false, mensagem: c.erro! };
  const exec = c.exec;
  if (exec?.etapa !== "PREVIA" || !exec.dados)
    return { ok: false, mensagem: "Gere a prévia antes de confirmar." };
  if (!exec.expiraEm || Date.parse(exec.expiraEm) < Date.now())
    return { ok: false, mensagem: "A prévia expirou (vale 5 minutos). Gere de novo." };

  // Trava: só um clique executa (dois cliques/abas não aplicam duas vezes).
  const emExec: Execucao = { etapa: "EXECUTANDO", previa: exec.previa, em: new Date().toISOString(), porId: userId };
  const trava = await prisma.gestorSugestao.updateMany({
    where: { id, status: "PENDENTE", execucao: { path: ["etapa"], equals: "PREVIA" } },
    data: { execucao: emExec as Prisma.InputJsonValue },
  });
  if (trava.count !== 1) return { ok: false, mensagem: "Esta ação já está sendo aplicada." };

  const agora = new Date();
  const titulo = exec.previa?.titulo ?? c.s.titulo;
  try {
    const r = await executarAcao(c.acao, exec.dados);
    const bruto = JSON.stringify(r.bruto ?? null).slice(0, 4000);
    if (r.ok) {
      await prisma.gestorSugestao.update({
        where: { id },
        data: {
          status: "FEITA",
          resolvidoEm: agora,
          resolvidoPorId: userId,
          aplicadaEm: agora,
          aplicadaPorId: userId,
          execucao: {
            etapa: "APLICADA",
            previa: exec.previa,
            resumo: r.resumo,
            em: agora.toISOString(),
            porId: userId,
            bruto,
          } as Prisma.InputJsonValue,
        },
      });
      await nota(c.s.clientId, `Aplicado pelo CRM: ${titulo}. ${r.resumo}`);
      // Agenda a releitura D+3/D+7 (ciclo de aprendizado).
      await registrarIntervencao(id);
    } else {
      await prisma.gestorSugestao.update({
        where: { id },
        data: {
          execucao: {
            etapa: "FALHOU",
            previa: exec.previa,
            erro: r.resumo,
            em: agora.toISOString(),
            porId: userId,
            bruto,
          } as Prisma.InputJsonValue,
        },
      });
      await nota(c.s.clientId, `Falha ao aplicar: ${titulo}. ${r.resumo} Confira na plataforma.`);
    }
    return { ok: r.ok, mensagem: r.resumo };
  } catch (e) {
    // Erro no meio do envio: não dá para saber se a plataforma aplicou.
    const erro = mensagemErro(e);
    await prisma.gestorSugestao.update({
      where: { id },
      data: {
        execucao: {
          etapa: "INCERTA",
          previa: exec.previa,
          erro,
          em: agora.toISOString(),
          porId: userId,
        } as Prisma.InputJsonValue,
      },
    });
    await nota(c.s.clientId, `Erro ao aplicar: ${titulo}. ${erro} Confira na plataforma antes de tentar de novo.`);
    return { ok: false, mensagem: `${erro} Confira na plataforma antes de tentar de novo.` };
  }
}

