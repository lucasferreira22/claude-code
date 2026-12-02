"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { desconectar } from "@/lib/nobreakads-oauth";
import { testarConexaoNb } from "@/lib/nobreakads";

export type TesteState = { ok?: string; error?: string } | undefined;

export async function desconectarNobreakAds() {
  const session = await auth();
  if (!session?.user) return;
  await desconectar();
  revalidatePath("/integracoes");
}

export async function testarNobreakAds(): Promise<TesteState> {
  const session = await auth();
  if (!session?.user) return { error: "Não autenticado" };
  try {
    const total = await testarConexaoNb();
    return { ok: `Conexão funcionando — ${total} cliente(s) no NoBreakAds.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
