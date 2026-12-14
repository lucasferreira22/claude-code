"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { desconectar, renovarAgora } from "@/lib/nobreakads-oauth";
import { testarConexaoNb, type VisaoAgencia } from "@/lib/nobreakads";
import { prisma } from "@/lib/prisma";

export type TesteState =
  | { ok?: string; error?: string; visao?: VisaoAgencia; renovado?: boolean }
  | undefined;

export async function desconectarNobreakAds() {
  const session = await auth();
  if (!session?.user) return;
  await desconectar();
  revalidatePath("/integracoes");
}

// Lê a visão geral da agência. Com "renovar", troca o token antes (teste de
// aceite: a leitura continua funcionando sem novo login).
export async function testarNobreakAds(
  _prev: TesteState,
  formData: FormData
): Promise<TesteState> {
  const session = await auth();
  if (!session?.user) return { error: "Não autenticado" };
  const renovar = formData.get("renovar") === "1";
  try {
    if (renovar) await renovarAgora();
    const visao = await testarConexaoNb();
    revalidatePath("/integracoes");
    return {
      ok: renovar
        ? "Acesso renovado e leitura funcionando sem novo login."
        : "Conexão funcionando.",
      visao,
      renovado: renovar,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// Corta uma conexão do Claude com o CRM (o conector para de funcionar até
// ser conectado de novo).
export async function revogarConexaoClaude(formData: FormData) {
  const session = await auth();
  if (!session?.user) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await prisma.oAuthToken.updateMany({
    where: { id, revogadoEm: null },
    data: { revogadoEm: new Date() },
  });
  revalidatePath("/integracoes");
}
