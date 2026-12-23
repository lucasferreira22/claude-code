// Webhook da API oficial do WhatsApp (Meta). A Meta chama aqui a cada
// mensagem recebida no número do Orquestrador e a cada status de envio.
// GET: validação do webhook (hub.verify_token). POST: eventos assinados.
import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assinaturaValida, lerWebhook, numeroAutorizado, verificacaoWebhook } from "@/lib/whatsapp-cloud";
import { atender, configOrquestrador } from "@/lib/orquestrador/agente";
import { credencialGateway } from "@/lib/orquestrador/ia";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const desafio = verificacaoWebhook(new URL(req.url).searchParams);
  if (desafio == null) return new NextResponse("Forbidden", { status: 403 });
  return new NextResponse(desafio, { status: 200, headers: { "Content-Type": "text/plain" } });
}

const STATUS_SAIDA: Record<string, string> = { sent: "ENVIADA", delivered: "ENTREGUE", read: "LIDA", failed: "ERRO" };

export async function POST(req: Request) {
  if (!process.env.WHATSAPP_APP_SECRET) {
    console.error("[whatsapp] WHATSAPP_APP_SECRET não configurado: evento recusado");
    return NextResponse.json({ erro: "webhook sem chave secreta configurada" }, { status: 503 });
  }
  const bruto = await req.text();
  if (!assinaturaValida(bruto, req.headers.get("x-hub-signature-256"))) {
    // Diagnóstico: quase sempre é o WHATSAPP_APP_SECRET diferente da chave do app.
    console.warn(
      `[whatsapp] evento recusado: assinatura inválida (cabeçalho ${req.headers.get("x-hub-signature-256") ? "presente" : "ausente"}). Confira o WHATSAPP_APP_SECRET.`
    );
    return NextResponse.json({ erro: "assinatura inválida" }, { status: 401 });
  }

  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return NextResponse.json({ ok: true });
  }
  const { mensagens, status } = lerWebhook(corpo);
  const meuNumeroId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  console.log(`[whatsapp] evento da Meta ok: ${mensagens.length} mensagem(ns), ${status.length} status`);

  // Status das mensagens enviadas (entregue, lida, falhou).
  for (const s of status) {
    const novo = STATUS_SAIDA[s.status];
    if (!novo) continue;
    await prisma.orquestradorMensagem
      .updateMany({ where: { wamid: s.wamid, direcao: "SAIDA" }, data: { status: novo, ...(s.erro ? { erro: s.erro } : {}) } })
      .catch(() => {});
  }

  if (!mensagens.length) return NextResponse.json({ ok: true });

  const cfg = await configOrquestrador();
  const novas: string[] = [];
  for (const m of mensagens) {
    if (meuNumeroId && m.numeroId && m.numeroId !== meuNumeroId) {
      console.warn(`[whatsapp] mensagem para outro número (phone_number_id ${m.numeroId}); ignorada`);
      continue;
    }
    const autorizado = cfg.ativo && numeroAutorizado(m.de, cfg.numeros);
    try {
      const linha = await prisma.orquestradorMensagem.create({
        data: {
          wamid: m.wamid,
          direcao: "ENTRADA",
          numero: m.de,
          // text (inclui botões), image, audio, document, video, sticker ou outro
          tipo: m.midia ? m.midia.tipo : m.texto ? "text" : "outro",
          texto: (m.texto ?? `[${m.tipo}]`).slice(0, 8000),
          anexos: m.midia ? { midia: m.midia } : undefined,
          // Número de fora (ou Orquestrador desligado): só registra, não responde.
          status: autorizado ? "RECEBIDA" : "IGNORADA",
          erro: autorizado ? null : cfg.ativo ? "número não autorizado" : "Orquestrador desligado",
        },
      });
      if (autorizado) novas.push(linha.id);
    } catch (e) {
      // A Meta reenvia o mesmo evento: o wamid único evita responder duas vezes.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
  }

  if (novas.length) {
    const credencial = await credencialGateway();
    // Responde 200 na hora para a Meta e atende em segundo plano.
    waitUntil(
      (async () => {
        for (const id of novas) await atender(id, credencial);
      })()
    );
  }
  return NextResponse.json({ ok: true });
}
