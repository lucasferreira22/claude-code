"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { processarReleituras } from "@/lib/intervencoes";

// "Ler agora": roda a mesma releitura do agendamento diário.
export async function lerAgoraAction() {
  const s = await auth();
  if (!s?.user) return;
  let msg: string;
  try {
    const r = await processarReleituras();
    msg = `Leituras feitas: ${r.lidas} (${r.concluidas} concluída(s)). ${r.aguardando} aguardando a janela fechar.${r.erros ? ` ${r.erros} com erro.` : ""}${r.novas ? ` ${r.novas} aplicação(ões) antiga(s) incluída(s).` : ""}`;
  } catch (e) {
    msg = `Não deu para ler: ${e instanceof Error ? e.message : String(e)}`;
  }
  revalidatePath("/gestor-ia/resultados");
  redirect(`/gestor-ia/resultados?msg=${encodeURIComponent(msg)}`);
}
