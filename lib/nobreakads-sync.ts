// Espelha ações do CRM no NoBreakAds: cadastrar e pausar/reativar clientes.
// Regras combinadas:
//  - Só clientes de categoria RECORRENTE (hospedagem e pontual ficam de fora).
//  - Entrar numa etapa marcada "pausa no NoBreakAds" desativa o cliente lá;
//    sair dela para uma etapa que conta como ativo reativa.
// Nunca quebra o fluxo do CRM: falhas viram uma nota no histórico do cliente.
import { prisma } from "@/lib/prisma";
import { normalizePhoneBR } from "@/lib/whatsapp";
import { podeEscreverClientes } from "@/lib/nobreakads-oauth";
import {
  buscarClientesNb,
  criarClienteNb,
  definirAtivoNb,
  nobreakadsConectado,
} from "@/lib/nobreakads";

export type ResultadoSync = { ok: boolean; mensagem: string } | null;

async function registrar(clientId: string, conteudo: string) {
  try {
    await prisma.clientNote.create({
      data: { clientId, conteudo: `[NoBreakAds] ${conteudo}` },
    });
  } catch {
    // nota é só informativa
  }
}

// A conexão atual não tem permissão de escrita em clientes.
async function semPermissao(clientId: string, acao: string): Promise<ResultadoSync> {
  const mensagem = `Não foi possível ${acao} no NoBreakAds: a conexão está só com leitura. Clique em Reconectar em Integrações e aprove a escrita em clientes.`;
  await registrar(clientId, mensagem);
  return { ok: false, mensagem };
}

function erroMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// Garante o vínculo: usa o id salvo; senão procura pelo nome (o cliente pode
// já existir lá) e, se `criar`, cadastra. Persiste o id encontrado/criado.
async function resolverVinculo(
  clientId: string,
  criar: boolean
): Promise<{ id: string; criado: boolean } | null> {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: {
      nomeRazaoSocial: true,
      observacoes: true,
      nobreakAdsClientId: true,
      contatos: { where: { tipo: "WHATSAPP" }, select: { valor: true } },
    },
  });
  if (!c) return null;
  if (c.nobreakAdsClientId) return { id: c.nobreakAdsClientId, criado: false };

  const { exato, parecidos } = await buscarClientesNb(c.nomeRazaoSocial);
  let id = exato?.id ?? null;
  let criado = false;

  if (!id && criar && parecidos.length > 0) {
    // Provavelmente já existe lá com outro nome: não cria duplicado.
    throw new Error(
      `há cadastro(s) com nome parecido (${parecidos
        .slice(0, 3)
        .map((p) => p.trade_name)
        .join(", ")}). Deixe o nome igual nos dois sistemas e clique em "Vincular ao NoBreakAds".`
    );
  }

  if (!id && criar) {
    const fone = normalizePhoneBR(c.contatos[0]?.valor);
    id = await criarClienteNb({
      trade_name: c.nomeRazaoSocial.trim(),
      description: c.observacoes?.trim() || undefined,
      whatsapp: fone ? `+${fone}` : undefined,
    });
    criado = true;
  }
  if (!id) return null;

  await prisma.client.update({
    where: { id: clientId },
    data: { nobreakAdsClientId: id },
  });
  return { id, criado };
}

// Cadastro: chamado ao criar um cliente (e pelo botão "Vincular" no detalhe).
export async function sincronizarCadastro(clientId: string): Promise<ResultadoSync> {
  if (!(await nobreakadsConectado())) return null;
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { categoria: true },
  });
  if (!c || c.categoria !== "RECORRENTE") return null;
  if (!(await podeEscreverClientes())) return semPermissao(clientId, "cadastrar");

  try {
    const r = await resolverVinculo(clientId, true);
    if (!r) return { ok: false, mensagem: "Não foi possível vincular." };
    const mensagem = r.criado
      ? "Cliente cadastrado no NoBreakAds."
      : "Cliente vinculado ao cadastro existente no NoBreakAds.";
    await registrar(clientId, mensagem);
    return { ok: true, mensagem };
  } catch (e) {
    const mensagem = `Falha ao cadastrar: ${erroMsg(e)}`;
    await registrar(clientId, mensagem);
    return { ok: false, mensagem };
  }
}

// Mudança de etapa: desativa ao entrar numa etapa de pausa; reativa ao sair
// dela para uma etapa que conta como cliente ativo.
export async function sincronizarEtapa(
  clientId: string,
  etapaAnteriorId: string | null,
  etapaNovaId: string | null
): Promise<ResultadoSync> {
  if (!(await nobreakadsConectado())) return null;
  if (etapaAnteriorId === etapaNovaId) return null;

  const [c, etapas] = await Promise.all([
    prisma.client.findUnique({
      where: { id: clientId },
      select: { categoria: true },
    }),
    prisma.pipelineStage.findMany({
      where: {
        id: { in: [etapaAnteriorId, etapaNovaId].filter(Boolean) as string[] },
      },
      select: { id: true, pausaNobreakAds: true, contaComoAtivo: true },
    }),
  ]);
  if (!c || c.categoria !== "RECORRENTE") return null;

  const anterior = etapas.find((e) => e.id === etapaAnteriorId);
  const nova = etapas.find((e) => e.id === etapaNovaId);
  const pausar = Boolean(nova?.pausaNobreakAds) && !anterior?.pausaNobreakAds;
  const reativar =
    Boolean(anterior?.pausaNobreakAds) &&
    !nova?.pausaNobreakAds &&
    Boolean(nova?.contaComoAtivo);
  if (!pausar && !reativar) return null;
  if (!(await podeEscreverClientes()))
    return semPermissao(clientId, pausar ? "desativar" : "reativar");

  try {
    // Ao reativar, cadastra se ainda não existir lá; ao pausar, só vincula.
    const r = await resolverVinculo(clientId, reativar);
    if (!r) {
      const mensagem =
        "Cliente não encontrado no NoBreakAds pelo nome — nada foi pausado.";
      await registrar(clientId, mensagem);
      return { ok: false, mensagem };
    }
    await definirAtivoNb(r.id, reativar);
    const mensagem = pausar
      ? "Cliente desativado no NoBreakAds (automações pausadas junto)."
      : "Cliente reativado no NoBreakAds.";
    await registrar(clientId, mensagem);
    return { ok: true, mensagem };
  } catch (e) {
    const mensagem = `Falha ao ${pausar ? "desativar" : "reativar"}: ${erroMsg(e)}`;
    await registrar(clientId, mensagem);
    return { ok: false, mensagem };
  }
}
