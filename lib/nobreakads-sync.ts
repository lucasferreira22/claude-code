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
  listarClientesNb,
  nobreakadsConectado,
  semelhancaNome,
  type ClienteNb,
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

// ---------------------------------------------------------------------------
// Vínculo por escolha: quando o nome no CRM é diferente do nome no NoBreakAds,
// o usuário escolhe o cadastro de lá numa lista. Nada é criado.
// ---------------------------------------------------------------------------

export type CandidatoNb = ClienteNb & { pontos: number };

// Clientes do NoBreakAds ainda sem vínculo no CRM, o mais parecido primeiro.
export async function candidatosVinculo(clientId: string): Promise<CandidatoNb[]> {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { nomeRazaoSocial: true },
  });
  if (!c) return [];
  const [todos, vinculados] = await Promise.all([
    listarClientesNb(),
    prisma.client.findMany({
      where: { nobreakAdsClientId: { not: null } },
      select: { nobreakAdsClientId: true },
    }),
  ]);
  const usados = new Set(vinculados.map((v) => v.nobreakAdsClientId));
  return todos
    .filter((n) => !usados.has(n.id))
    .map((n) => ({ ...n, pontos: semelhancaNome(c.nomeRazaoSocial, n.trade_name) }))
    .sort(
      (a, b) =>
        b.pontos - a.pontos ||
        Number(b.is_active) - Number(a.is_active) ||
        a.trade_name.localeCompare(b.trade_name, "pt-BR")
    );
}

// Vincula ao cadastro escolhido (id do NoBreakAds). Só leitura lá: não cria
// nem altera nada no NoBreakAds.
export async function vincularExistente(
  clientId: string,
  nobreakadsId: string
): Promise<{ ok: boolean; mensagem: string }> {
  const nbId = nobreakadsId.trim();
  if (!nbId) return { ok: false, mensagem: "Escolha o cliente do NoBreakAds." };
  if (!(await nobreakadsConectado()))
    return { ok: false, mensagem: "O NoBreakAds não está conectado." };

  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { nomeRazaoSocial: true, nobreakAdsClientId: true },
  });
  if (!c) return { ok: false, mensagem: "Cliente não encontrado." };
  if (c.nobreakAdsClientId === nbId)
    return { ok: true, mensagem: "Este cliente já está vinculado a esse cadastro." };
  if (c.nobreakAdsClientId)
    return {
      ok: false,
      mensagem: "Este cliente já está vinculado a outro cadastro do NoBreakAds.",
    };

  const outro = await prisma.client.findFirst({
    where: { nobreakAdsClientId: nbId },
    select: { nomeRazaoSocial: true },
  });
  if (outro)
    return {
      ok: false,
      mensagem: `Esse cadastro do NoBreakAds já está vinculado a "${outro.nomeRazaoSocial}".`,
    };

  let alvo: ClienteNb | undefined;
  try {
    alvo = (await listarClientesNb()).find((n) => n.id === nbId);
  } catch (e) {
    return { ok: false, mensagem: `Não foi possível consultar o NoBreakAds: ${erroMsg(e)}` };
  }
  if (!alvo) return { ok: false, mensagem: "Esse cliente não existe no NoBreakAds." };

  // Grava só se continuar sem vínculo (evita corrida com outro clique).
  const r = await prisma.client.updateMany({
    where: { id: clientId, nobreakAdsClientId: null },
    data: { nobreakAdsClientId: nbId },
  });
  if (r.count === 0)
    return { ok: false, mensagem: "O cliente foi vinculado por outra ação; recarregue a página." };

  const inativo = alvo.is_active ? "" : " (está inativo lá)";
  const mensagem = `Vinculado ao cadastro "${alvo.trade_name}"${inativo}, escolhido manualmente.`;
  await registrar(clientId, mensagem);
  return { ok: true, mensagem };
}
