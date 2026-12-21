"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { parseValorBR } from "@/lib/finance";
import { calibrarCliente, CAMPOS_MANUAIS, rodarDiario } from "@/lib/monitor";

async function logado() {
  const s = await auth();
  if (!s?.user) throw new Error("Não autenticado");
}

// "Rodar agora": a mesma rotina do agendamento, em partes até ~50 s.
export async function rodarMonitorAction() {
  await logado();
  const inicio = Date.now();
  let msg = "";
  try {
    let r = await rodarDiario({ tempoMaxMs: 45_000 });
    while (r.continuar && Date.now() - inicio < 40_000) r = await rodarDiario({ tempoMaxMs: 50_000 - (Date.now() - inicio) });
    const e = r.exec;
    msg = r.ocupado
      ? "O monitor já está rodando agora (agendamento ou outro clique). Aguarde um pouco e recarregue."
      : r.continuar
      ? `Parcial: ${e.processados} de ${e.clientes} cliente(s) lidos. Clique de novo para continuar.`
      : `Concluído: ${e.processados} cliente(s), ${e.alertas} alerta(s) ativo(s), ${e.calibrados} calibração(ões) hoje.`;
  } catch (e) {
    msg = `Não deu para rodar: ${e instanceof Error ? e.message : String(e)}`;
  }
  revalidatePath("/gestor-ia/monitor");
  revalidatePath("/gestor-ia");
  redirect(`/gestor-ia/monitor?msg=${encodeURIComponent(msg)}`);
}

// Liberar uma nova rodada hoje (a rotina roda uma vez por dia).
export async function reiniciarDiaAction() {
  await logado();
  await prisma.monitorExecucao.deleteMany({ where: { concluidoEm: { not: null } } });
  return rodarMonitorAction();
}

export async function recalibrarAction(clientId: string) {
  await logado();
  let erro = "";
  try {
    await calibrarCliente(clientId);
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
  }
  revalidatePath(`/clientes/${clientId}`);
  redirect(`/clientes/${clientId}?${erro ? `erroCal=${encodeURIComponent(erro)}` : "calOk=1"}#limites`);
}

// Ajustes manuais: campo vazio = automático (calibrado ou padrão).
export async function salvarLimitesAction(clientId: string, formData: FormData) {
  await logado();
  const out: Record<string, number> = {};
  for (const k of Object.keys(CAMPOS_MANUAIS)) {
    const v = parseValorBR(formData.get(k));
    if (v != null && v > 0) out[k] = v;
  }
  await prisma.client.update({
    where: { id: clientId },
    data: { limitesManuais: Object.keys(out).length ? (out as Prisma.InputJsonValue) : Prisma.DbNull },
  });
  revalidatePath(`/clientes/${clientId}`);
  redirect(`/clientes/${clientId}?limOk=1#limites`);
}

// Aviso dos alertas novos no WhatsApp: ligar/desligar e nome do grupo interno.
export async function salvarWhatsappMonitorAction(formData: FormData) {
  await logado();
  const ativo = formData.get("ativo") === "1";
  const grupo = String(formData.get("grupo") ?? "").trim().slice(0, 120);
  const volta = (msg: string) => redirect(`/gestor-ia/monitor?msg=${encodeURIComponent(msg)}`);
  if (ativo && !grupo) volta("Informe o nome do grupo para ligar o aviso.");
  const atual = await prisma.perfilAgencia.findUnique({ where: { id: "agencia" }, select: { id: true } });
  if (!atual) volta("Cadastre antes o perfil da agência (Administração → Perfil da agência).");
  await prisma.perfilAgencia.update({
    where: { id: "agencia" },
    data: { monitorWhatsapp: ativo, ...(grupo ? { monitorWhatsappGrupo: grupo } : {}) },
  });
  revalidatePath("/gestor-ia/monitor");
  volta(ativo ? `Aviso no WhatsApp ligado: grupo "${grupo}".` : "Aviso no WhatsApp desligado.");
}
