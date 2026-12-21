// Monitor diário → aviso no WhatsApp (pedido do dono, 12/2026).
//
// No fim de cada rodada, manda UMA mensagem com os alertas que apareceram
// naquela rodada (os que continuam de dias anteriores não se repetem) para um
// grupo interno da agência no NoBreakAds, achado pelo nome configurado no CRM.
// Sem alerta novo, não manda nada. O envio é a ordem permanente do dono para
// esta rotina: só sai se o NoBreakAds disser que o envio dispensa prévia
// (prior_request_eligible); senão fica registrado como erro e nada é enviado.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { limparMarcadores, normalizarNome, type SessaoMcp } from "@/lib/nobreakads";

export const PREFIXO_ALERTA_WPP = "MON:";
const LIMITE_TEXTO = 3900;

export type AvisoWhatsapp = {
  status: "enviado" | "na_fila" | "sem_novos" | "desligado" | "erro" | "enviando";
  em: string;
  alertas?: number;
  grupo?: string;
  erro?: string;
};

export async function configWhatsappMonitor(): Promise<{ ativo: boolean; grupo: string }> {
  const p = await prisma.perfilAgencia.findUnique({
    where: { id: "agencia" },
    select: { monitorWhatsapp: true, monitorWhatsappGrupo: true },
  });
  return { ativo: p?.monitorWhatsapp ?? true, grupo: p?.monitorWhatsappGrupo?.trim() || "Verificação de Saldo" };
}

function urlCrm(): string {
  return (process.env.CRM_URL_PUBLICA?.trim() || "https://crm.focusdigitall.com.br").replace(/\/$/, "");
}

type AlertaNovo = { clienteNome: string; prioridade: string; titulo: string };

// Texto da mensagem: por cliente, críticos primeiro; corta com "e mais N"
// para caber no limite do WhatsApp.
export function montarTexto(dia: string, alertas: AlertaNovo[]): string {
  const [a, m, d] = dia.split("-");
  const porCliente = new Map<string, AlertaNovo[]>();
  for (const x of alertas) porCliente.set(x.clienteNome, [...(porCliente.get(x.clienteNome) ?? []), x]);
  const peso = (l: AlertaNovo[]) => l.filter((x) => x.prioridade === "ALTA").length;
  const clientes = [...porCliente.entries()].sort((x, y) => peso(y[1]) - peso(x[1]) || x[0].localeCompare(y[0], "pt-BR"));

  const criticos = alertas.filter((x) => x.prioridade === "ALTA").length;
  const cabecalho =
    `🔔 *Monitor diário · ${d}/${m}/${a}*\n` +
    `${alertas.length} alerta(s) novo(s) em ${clientes.length} cliente(s)` +
    (criticos ? ` · ${criticos} crítico(s)` : "") +
    "\n";
  const rodape = `\nDetalhes no CRM → Gestor IA → Monitor diário\n${urlCrm()}/gestor-ia/monitor`;

  let corpo = "";
  let usados = 0;
  for (const [nome, lista] of clientes) {
    const linhas = [...lista]
      .sort((x, y) => (x.prioridade === "ALTA" ? 0 : 1) - (y.prioridade === "ALTA" ? 0 : 1))
      .map((x) => `${x.prioridade === "ALTA" ? "🔴" : "🟡"} ${x.titulo.replace(/^\[Monitor\]\s*/, "")}`);
    const bloco = `\n*${nome}*\n${linhas.join("\n")}\n`;
    const resto = alertas.length - usados - lista.length;
    const reserva = resto > 0 ? 40 : 0;
    if ((cabecalho + corpo + bloco + rodape).length + reserva > LIMITE_TEXTO) break;
    corpo += bloco;
    usados += lista.length;
  }
  const faltam = alertas.length - usados;
  if (faltam > 0) corpo += `\n…e mais ${faltam} alerta(s) no CRM.\n`;
  return cabecalho + corpo + rodape;
}

async function salvar(execId: string, aviso: AvisoWhatsapp) {
  await prisma.monitorExecucao.update({ where: { id: execId }, data: { whatsapp: aviso as unknown as Prisma.InputJsonValue } });
  return aviso;
}

// Chamada uma vez por rodada (antes de marcar a rodada como concluída).
export async function avisarAlertasNovos(
  exec: { id: string; dia: string; iniciadoEm: Date; whatsapp: Prisma.JsonValue | null },
  conexao: () => Promise<SessaoMcp>
): Promise<AvisoWhatsapp> {
  const agora = () => new Date().toISOString();
  // Já tentou nesta rodada (inclusive "enviando" interrompido): não repete,
  // para nunca mandar a mesma mensagem duas vezes.
  if (exec.whatsapp) return exec.whatsapp as unknown as AvisoWhatsapp;

  const cfg = await configWhatsappMonitor();
  if (!cfg.ativo) return salvar(exec.id, { status: "desligado", em: agora() });

  const novos = await prisma.gestorSugestao.findMany({
    where: { status: "PENDENTE", controleId: { startsWith: PREFIXO_ALERTA_WPP }, criadoEm: { gte: exec.iniciadoEm } },
    orderBy: [{ prioridade: "asc" }, { criadoEm: "asc" }],
    select: { clienteNome: true, prioridade: true, titulo: true },
  });
  if (!novos.length) return salvar(exec.id, { status: "sem_novos", em: agora(), alertas: 0 });

  try {
    const s = await conexao();
    const grupos = await s.chamar<{ items?: { id: string; nome: string }[] }>("internal_groups_list", {});
    const alvo = normalizarNome(cfg.grupo);
    const achado = (grupos?.items ?? []).find((g) => normalizarNome(g.nome).includes(alvo));
    const grupo = achado ? { id: achado.id, nome: limparMarcadores(achado.nome) } : null;
    if (!grupo)
      return salvar(exec.id, {
        status: "erro",
        em: agora(),
        alertas: novos.length,
        erro: `O grupo "${cfg.grupo}" não está cadastrado como grupo interno no NoBreakAds.`,
      });

    const previa = await s.chamar<{ confirm_token?: string; content_hash?: string; prior_request_eligible?: boolean }>(
      "conversations_prepare_message",
      { target: { type: "internal_group", group_id: grupo.id }, text: montarTexto(exec.dia, novos) }
    );
    if (!previa?.confirm_token || !previa.content_hash)
      return salvar(exec.id, { status: "erro", em: agora(), alertas: novos.length, grupo: grupo.nome, erro: "O NoBreakAds não devolveu a prévia da mensagem." });
    if (previa.prior_request_eligible !== true)
      return salvar(exec.id, {
        status: "erro",
        em: agora(),
        alertas: novos.length,
        grupo: grupo.nome,
        erro: "O NoBreakAds pediu confirmação manual para este envio; nada foi enviado.",
      });

    await salvar(exec.id, { status: "enviando", em: agora(), alertas: novos.length, grupo: grupo.nome });
    const r = await s.chamar<{ status?: string; error?: string; message?: string }>("conversations_send_message", {
      confirm_token: previa.confirm_token,
      content_hash: previa.content_hash,
      authorization_mode: "prior_explicit_request",
      idempotency_key: `monitor-diario-${exec.id}`,
    });
    const st = String(r?.status ?? "").toLowerCase();
    if (st === "sent") return salvar(exec.id, { status: "enviado", em: agora(), alertas: novos.length, grupo: grupo.nome });
    if (st === "queued") return salvar(exec.id, { status: "na_fila", em: agora(), alertas: novos.length, grupo: grupo.nome });
    return salvar(exec.id, {
      status: "erro",
      em: agora(),
      alertas: novos.length,
      grupo: grupo.nome,
      erro: `Envio não aceito (${st || "sem status"})${r?.error || r?.message ? `: ${String(r.error ?? r.message).slice(0, 200)}` : ""}.`,
    });
  } catch (e) {
    return salvar(exec.id, {
      status: "erro",
      em: agora(),
      alertas: novos.length,
      erro: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    });
  }
}
