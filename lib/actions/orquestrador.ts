"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { configOrquestrador, responder } from "@/lib/orquestrador/agente";
import { chamarModelo, credencialGateway, modeloOrquestrador } from "@/lib/orquestrador/ia";
import { enviarModelo, foraDaJanela, inscreverContaNoApp, listaNumeros } from "@/lib/whatsapp-cloud";

const CAMINHO = "/gestor-ia/orquestrador";
const volta = (msg: string) => redirect(`${CAMINHO}?msg=${encodeURIComponent(msg)}`);

async function usuario() {
  const s = await auth();
  if (!s?.user?.id) throw new Error("Não autenticado");
  return s.user.id;
}

export async function salvarOrquestradorAction(formData: FormData) {
  const userId = await usuario();
  const ativo = formData.get("ativo") === "1";
  const texto = String(formData.get("numeros") ?? "").slice(0, 500);
  const numeros = listaNumeros(texto);
  const limite = Math.round(Number(formData.get("limite") ?? 60));
  if (!Number.isFinite(limite) || limite < 1 || limite > 500) volta("O limite por dia precisa ser entre 1 e 500.");
  if (ativo && !numeros.length) volta("Informe pelo menos um número (com DDI e DDD, ex.: 5511999998888) para ligar.");
  const atual = await prisma.perfilAgencia.findUnique({ where: { id: "agencia" }, select: { id: true } });
  if (!atual) volta("Cadastre antes o perfil da agência (Administração → Perfil da agência).");
  await prisma.perfilAgencia.update({
    where: { id: "agencia" },
    data: {
      orquestradorAtivo: ativo,
      orquestradorNumeros: numeros.join(", "),
      orquestradorLimiteDia: limite,
      // O Orquestrador age em nome de quem salvou a configuração.
      orquestradorUsuarioId: userId,
    },
  });
  revalidatePath(CAMINHO);
  volta(ativo ? `Orquestrador ligado para ${numeros.length} número(s).` : "Orquestrador desligado.");
}

// Abre a conversa com o modelo aprovado hello_world (único jeito de começar
// fora da janela de 24 h). Depois que você responder, ele pode mandar texto livre.
export async function testarWhatsappAction() {
  await usuario();
  const cfg = await configOrquestrador();
  const para = cfg.numeros[0];
  if (!para) volta("Cadastre seu número antes de testar.");
  let msg: string;
  try {
    const wamid = await enviarModelo(para);
    await prisma.orquestradorMensagem.create({
      data: { wamid, direcao: "SAIDA", numero: para, tipo: "template", texto: "[modelo hello_world]", status: "ENVIADA" },
    });
    msg = `Modelo hello_world enviado para ${para}. Responda qualquer coisa no WhatsApp para abrir a conversa.`;
  } catch (e) {
    msg = `A Meta recusou o envio: ${e instanceof Error ? e.message : String(e)}`;
  }
  revalidatePath(CAMINHO);
  volta(msg);
}

// Texto livre: só funciona dentro de 24 h da sua última mensagem.
export async function testarTextoAction() {
  await usuario();
  const cfg = await configOrquestrador();
  const para = cfg.numeros[0];
  if (!para) volta("Cadastre seu número antes de testar.");
  let msg: string;
  try {
    await responder(para, "Oi! Aqui é o Orquestrador da Focus. Estou conectado. Pode me pedir o que precisar. 🙂");
    msg = "Mensagem de texto enviada.";
  } catch (e) {
    msg = foraDaJanela(e)
      ? "Fora da janela de 24 h: mande antes uma mensagem sua para o número (ou use o teste com modelo)."
      : `A Meta recusou o envio: ${e instanceof Error ? e.message : String(e)}`;
  }
  revalidatePath(CAMINHO);
  volta(msg);
}

// Confere se o CRM consegue falar com o Claude pelo AI Gateway (e se há crédito).
export async function testarClaudeAction() {
  await usuario();
  const credencial = await credencialGateway();
  if (!credencial) volta("Sem credencial do AI Gateway: na Vercel ela é automática; fora dela, configure AI_GATEWAY_API_KEY.");
  let msg: string;
  try {
    const r = await chamarModelo({
      credencial: credencial!,
      sistema: "Responda apenas com a palavra OK.",
      ferramentas: [],
      mensagens: [{ role: "user", content: "teste" }],
      maxTokens: 10,
      timeoutMs: 20_000,
    });
    const t = r.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    msg = `Claude respondeu (${modeloOrquestrador()}): "${t.slice(0, 40)}".`;
  } catch (e) {
    msg = `Falha ao falar com o Claude: ${e instanceof Error ? e.message : String(e)}`;
  }
  volta(msg);
}

// Inscreve a conta do WhatsApp no app (sem isso a Meta não entrega as
// mensagens recebidas ao webhook, mesmo com o webhook verificado).
export async function inscreverContaAction() {
  await usuario();
  let msg: string;
  try {
    const apps = await inscreverContaNoApp();
    msg = apps.length
      ? `Conta do WhatsApp inscrita. Apps que recebem as mensagens: ${apps.join(", ")}. Mande uma mensagem de novo.`
      : "A Meta aceitou a inscrição, mas não listou nenhum app. Confira o token e o WHATSAPP_WABA_ID.";
  } catch (e) {
    msg = `A Meta recusou a inscrição: ${e instanceof Error ? e.message : String(e)}`;
  }
  volta(msg);
}
