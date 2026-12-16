"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { sincronizarCadastro, vincularExistente } from "@/lib/nobreakads-sync";

// Botão "Procurar pelo nome ou cadastrar" no detalhe do cliente: procura pelo
// nome igual lá e, se não existir nada parecido, cadastra. O resultado fica registrado no diário.
export async function vincularNobreakAds(clientId: string) {
  const session = await auth();
  if (!session?.user) return;

  await sincronizarCadastro(clientId);
  revalidatePath(`/clientes/${clientId}`);
}

// Vincula ao cliente do NoBreakAds escolhido na lista. Não cria nada lá.
export async function vincularNobreakAdsEscolhido(clientId: string, formData: FormData) {
  const session = await auth();
  if (!session?.user) return;

  const r = await vincularExistente(clientId, String(formData.get("nbId") ?? ""));
  revalidatePath(`/clientes/${clientId}`);
  redirect(
    `/clientes/${clientId}?${r.ok ? "nbOk=1" : `nbErro=${encodeURIComponent(r.mensagem)}`}#nobreakads`
  );
}
