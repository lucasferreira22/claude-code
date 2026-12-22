// Configuração do Orquestrador no WhatsApp (tela Gestor IA → Orquestrador).
import { prisma } from "@/lib/prisma";
import { listaNumeros } from "@/lib/whatsapp-cloud";

export type ConfigOrquestrador = {
  ativo: boolean;
  numeros: string[];
  usuarioId: string | null;
  limiteDia: number;
};

export async function configOrquestrador(): Promise<ConfigOrquestrador> {
  const p = await prisma.perfilAgencia
    .findUnique({
      where: { id: "agencia" },
      select: { orquestradorAtivo: true, orquestradorNumeros: true, orquestradorUsuarioId: true, orquestradorLimiteDia: true },
    })
    .catch(() => null);
  return {
    ativo: p?.orquestradorAtivo ?? false,
    numeros: listaNumeros(p?.orquestradorNumeros ?? ""),
    usuarioId: p?.orquestradorUsuarioId ?? null,
    limiteDia: p?.orquestradorLimiteDia ?? 60,
  };
}
