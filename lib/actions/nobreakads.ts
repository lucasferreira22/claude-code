"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { sincronizarCadastro } from "@/lib/nobreakads-sync";

// Botão "Vincular ao NoBreakAds" no detalhe do cliente: procura pelo nome lá
// e, se não existir, cadastra. O resultado fica registrado no diário.
export async function vincularNobreakAds(clientId: string) {
  const session = await auth();
  if (!session?.user) return;

  await sincronizarCadastro(clientId);
  revalidatePath(`/clientes/${clientId}`);
}
