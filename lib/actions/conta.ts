"use server";

import bcrypt from "bcryptjs";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

export type SenhaState = { ok?: string; error?: string } | undefined;

// Troca a senha do usuário logado (exige a senha atual).
export async function alterarSenha(
  _prev: SenhaState,
  formData: FormData
): Promise<SenhaState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Não autenticado" };

  const atual = String(formData.get("atual") ?? "");
  const nova = String(formData.get("nova") ?? "");
  const confirmar = String(formData.get("confirmar") ?? "");

  if (nova.length < 8) return { error: "A nova senha precisa ter pelo menos 8 caracteres." };
  if (nova !== confirmar) return { error: "A confirmação não bate com a nova senha." };
  if (nova === atual) return { error: "A nova senha precisa ser diferente da atual." };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { senhaHash: true },
  });
  if (!user || !(await bcrypt.compare(atual, user.senhaHash)))
    return { error: "Senha atual incorreta." };

  await prisma.user.update({
    where: { id: session.user.id },
    data: { senhaHash: await bcrypt.hash(nova, 10) },
  });
  return { ok: "Senha alterada. Use a nova senha no próximo login." };
}
