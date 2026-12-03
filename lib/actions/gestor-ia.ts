"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { gerarChaveGestor } from "@/lib/gestor-ia";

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
