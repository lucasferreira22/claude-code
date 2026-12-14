"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { gerarChaveGestor } from "@/lib/gestor-ia";
import {
  confirmarAcaoSugestao,
  prepararAcaoSugestao,
  type AplicarState,
  type PreviaState,
} from "@/lib/gestor-aplicar";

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

export type { PreviaState, AplicarState } from "@/lib/gestor-aplicar";

export async function prepararAcaoAction(id: string): Promise<PreviaState> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, erro: "Não autenticado" };
  return prepararAcaoSugestao(id, session.user.id);
}

export async function confirmarAcaoAction(id: string): Promise<AplicarState> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, mensagem: "Não autenticado" };
  return confirmarAcaoSugestao(id, session.user.id);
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
