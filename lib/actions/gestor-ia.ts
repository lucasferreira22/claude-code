"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { acaoSchema, gerarChaveGestor } from "@/lib/gestor-ia";
import {
  AcaoInvalida,
  executarAcao,
  mensagemErro,
  prepararAcao,
  type Previa,
} from "@/lib/nobreakads-acoes";

function revalidar(clientId?: string | null) {
  revalidatePath("/gestor-ia");
  revalidatePath("/painel");
  if (clientId) revalidatePath(`/clientes/${clientId}`);
}

// Marca a sugestão como feita/descartada (ou volta para pendente).
export async function resolverSugestao(
  id: string,
  status: "FEITA" | "DESCARTADA" | "PENDENTE"
) {
  const session = await auth();
  if (!session?.user) return;
  const s = await prisma.gestorSugestao.update({
    where: { id },
    data: {
      status,
      resolvidoEm: status === "PENDENTE" ? null : new Date(),
      resolvidoPorId: status === "PENDENTE" ? null : session.user.id,
    },
    select: { clientId: true },
  });
  revalidar(s.clientId);
}

// Nota do usuário numa sugestão (o gestor IA lê antes das próximas análises).
export type NotaState = { ok?: boolean; erro?: string } | undefined;

export async function adicionarNota(
  sugestaoId: string,
  _prev: NotaState,
  formData: FormData
): Promise<NotaState> {
  const session = await auth();
  if (!session?.user?.id) return { erro: "Não autenticado" };
  const texto = String(formData.get("texto") ?? "").trim();
  if (!texto) return { erro: "Escreva a nota." };
  if (texto.length > 2000) return { erro: "Nota muito longa (máx. 2000 caracteres)." };
  const s = await prisma.gestorSugestao.findUnique({
    where: { id: sugestaoId },
    select: { clientId: true },
  });
  if (!s) return { erro: "Sugestão não encontrada." };
  await prisma.gestorNota.create({
    data: {
      sugestaoId,
      autorId: session.user.id,
      texto,
      geral: formData.get("geral") === "on",
    },
  });
  revalidar(s.clientId);
  return { ok: true };
}

export async function excluirNota(id: string) {
  const session = await auth();
  if (!session?.user) return;
  const n = await prisma.gestorNota
    .delete({ where: { id }, select: { sugestao: { select: { clientId: true } } } })
    .catch(() => null);
  revalidar(n?.sugestao.clientId);
}

export type ChaveState = { token?: string; error?: string } | undefined;

// Gera a chave que a tarefa agendada usa para enviar as análises.
// O valor aparece uma única vez na tela.
export async function gerarChaveAction(): Promise<ChaveState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Não autenticado" };
  const token = await gerarChaveGestor(session.user.id);
  revalidatePath("/gestor-ia");
  return { token };
}

// ---------------------------------------------------------------------------
// Botão "Aplicar": prévia (lê a plataforma, não altera nada) → confirmação do
// usuário → execução. O gestor IA nunca executa sozinho: só sugere a ação.
// ---------------------------------------------------------------------------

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

export async function prepararAcaoAction(id: string): Promise<PreviaState> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, erro: "Não autenticado" };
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
      porId: session.user.id,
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

export async function confirmarAcaoAction(id: string): Promise<AplicarState> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, mensagem: "Não autenticado" };
  const c = await carregar(id);
  if ("erro" in c) return { ok: false, mensagem: c.erro! };
  const exec = c.exec;
  if (exec?.etapa !== "PREVIA" || !exec.dados)
    return { ok: false, mensagem: "Gere a prévia antes de confirmar." };
  if (!exec.expiraEm || Date.parse(exec.expiraEm) < Date.now())
    return { ok: false, mensagem: "A prévia expirou (vale 5 minutos). Gere de novo." };

  // Trava: só um clique executa (dois cliques/abas não aplicam duas vezes).
  const emExec: Execucao = { etapa: "EXECUTANDO", previa: exec.previa, em: new Date().toISOString(), porId: session.user.id };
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
          resolvidoPorId: session.user.id,
          aplicadaEm: agora,
          aplicadaPorId: session.user.id,
          execucao: {
            etapa: "APLICADA",
            previa: exec.previa,
            resumo: r.resumo,
            em: agora.toISOString(),
            porId: session.user.id,
            bruto,
          } as Prisma.InputJsonValue,
        },
      });
      await nota(c.s.clientId, `Aplicado pelo CRM: ${titulo}. ${r.resumo}`);
    } else {
      await prisma.gestorSugestao.update({
        where: { id },
        data: {
          execucao: {
            etapa: "FALHOU",
            previa: exec.previa,
            erro: r.resumo,
            em: agora.toISOString(),
            porId: session.user.id,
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
          porId: session.user.id,
        } as Prisma.InputJsonValue,
      },
    });
    await nota(c.s.clientId, `Erro ao aplicar: ${titulo}. ${erro} Confira na plataforma antes de tentar de novo.`);
    return { ok: false, mensagem: `${erro} Confira na plataforma antes de tentar de novo.` };
  }
}

// Cancelar a prévia: descarta os tokens guardados.
export async function cancelarPreviaAction(id: string): Promise<void> {
  const session = await auth();
  if (!session?.user) return;
  await prisma.gestorSugestao.updateMany({
    where: { id, execucao: { path: ["etapa"], equals: "PREVIA" } },
    data: { execucao: { etapa: "CANCELADA" } as Prisma.InputJsonValue },
  });
}
