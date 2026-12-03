// Gestor de tráfego IA: recebe as análises da tarefa agendada e guarda as
// sugestões por cliente. A tarefa se autentica com uma chave gerada no CRM
// (tela Gestor IA); no banco fica só o hash SHA-256 dela.
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizarNome } from "@/lib/nobreakads";

const ID_CHAVE = "gestor-ia";

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Gera uma chave nova (invalida a anterior) e devolve o valor UMA vez.
export async function gerarChaveGestor(userId: string): Promise<string> {
  const token = `gia_${randomBytes(32).toString("base64url")}`;
  const metadados = {
    tokenHash: hash(token),
    geradaEm: new Date().toISOString(),
    geradaPor: userId,
  } as Prisma.InputJsonValue;
  await prisma.integracao.upsert({
    where: { id: ID_CHAVE },
    create: { id: ID_CHAVE, metadados },
    update: { metadados },
  });
  return token;
}

export async function statusChaveGestor(): Promise<{ geradaEm: string | null }> {
  const l = await prisma.integracao
    .findUnique({ where: { id: ID_CHAVE } })
    .catch(() => null);
  const m = (l?.metadados as Record<string, string> | null) ?? {};
  return { geradaEm: m.tokenHash ? m.geradaEm ?? null : null };
}

export async function chaveValida(authorization: string | null): Promise<boolean> {
  const token = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
  if (!token) return false;
  const l = await prisma.integracao.findUnique({ where: { id: ID_CHAVE } });
  const esperado = (l?.metadados as Record<string, string> | null)?.tokenHash;
  if (!esperado) return false;
  const a = Buffer.from(hash(token), "hex");
  const b = Buffer.from(esperado, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Formato do envio (documentado no prompt da tarefa agendada)
// ---------------------------------------------------------------------------
export const CATEGORIAS = [
  "CRIATIVO",
  "CAMPANHA",
  "TERMOS",
  "ORCAMENTO",
  "ALERTA",
  "PARADO",
  "OUTRO",
] as const;

export const analiseSchema = z.object({
  rodadaId: z.string().trim().min(1).max(120),
  rodadaEm: z.string().datetime({ offset: true }).optional(),
  resumo: z.string().max(4000).optional(),
  sugestoes: z
    .array(
      z.object({
        nobreakadsClientId: z.string().trim().max(64).optional(),
        cliente: z.string().trim().min(1).max(200),
        plataforma: z.enum(["META", "GOOGLE", "GERAL"]).default("GERAL"),
        prioridade: z.enum(["ALTA", "MEDIA", "BAIXA"]).default("MEDIA"),
        categoria: z.enum(CATEGORIAS).catch("OUTRO"),
        titulo: z.string().trim().min(1).max(300),
        detalhe: z.string().trim().max(3000).optional(),
      })
    )
    .max(300),
});

export type AnaliseEntrada = z.infer<typeof analiseSchema>;

// Grava a análise. Repetir a mesma rodadaId não duplica. Sugestões pendentes
// de análises anteriores viram SUBSTITUIDA (a nova rodada é a vigente).
export async function registrarAnalise(dados: AnaliseEntrada) {
  const existente = await prisma.gestorAnalise.findUnique({
    where: { rodadaId: dados.rodadaId },
    select: { id: true, _count: { select: { sugestoes: true } } },
  });
  if (existente)
    return { analiseId: existente.id, sugestoes: existente._count.sugestoes, duplicada: true, semCliente: [] as string[] };

  // Casa cada sugestão com um cliente do CRM: id do NoBreakAds, depois nome.
  const clientes = await prisma.client.findMany({
    select: { id: true, nomeRazaoSocial: true, nobreakAdsClientId: true },
  });
  const porNb = new Map(
    clientes.filter((c) => c.nobreakAdsClientId).map((c) => [c.nobreakAdsClientId!, c])
  );
  const porNome = new Map(clientes.map((c) => [normalizarNome(c.nomeRazaoSocial), c]));

  const vincular = new Map<string, string>(); // clientId → nobreakAdsClientId
  const semCliente = new Set<string>();
  const linhas = dados.sugestoes.map((s) => {
    let c = s.nobreakadsClientId ? porNb.get(s.nobreakadsClientId) : undefined;
    if (!c) {
      c = porNome.get(normalizarNome(s.cliente));
      if (c && s.nobreakadsClientId && !c.nobreakAdsClientId)
        vincular.set(c.id, s.nobreakadsClientId);
    }
    if (!c) semCliente.add(s.cliente);
    return {
      clientId: c?.id ?? null,
      clienteNome: s.cliente,
      plataforma: s.plataforma,
      prioridade: s.prioridade,
      categoria: s.categoria,
      titulo: s.titulo,
      detalhe: s.detalhe || null,
    };
  });

  const analise = await prisma.$transaction(async (tx) => {
    await tx.gestorSugestao.updateMany({
      where: { status: "PENDENTE" },
      data: { status: "SUBSTITUIDA" },
    });
    const a = await tx.gestorAnalise.create({
      data: {
        rodadaId: dados.rodadaId,
        resumo: dados.resumo || null,
        rodadaEm: dados.rodadaEm ? new Date(dados.rodadaEm) : new Date(),
        sugestoes: { create: linhas },
      },
    });
    // Aproveita para gravar o vínculo com o NoBreakAds achado pelo nome.
    for (const [clientId, nbId] of vincular)
      await tx.client.update({
        where: { id: clientId },
        data: { nobreakAdsClientId: nbId },
      });
    return a;
  });

  return {
    analiseId: analise.id,
    sugestoes: linhas.length,
    duplicada: false,
    semCliente: [...semCliente],
  };
}
