// Criativos no WhatsApp: o Orquestrador manda as peças para o dono validar
// (imagem/vídeo de verdade, com gancho e texto na legenda). A decisão
// (aprovar, ajuste, reprovar) passa pela confirmação "SIM <código>".
import { prisma } from "@/lib/prisma";
import { ROTULO_STATUS_CRIATIVO } from "@/lib/criativos";
import { enviarMidia, enviarModelo, enviarTexto, foraDaJanela, subirMidia } from "@/lib/whatsapp-cloud";
import { configOrquestrador } from "./config";

type Entrega = {
  id: string;
  tipo: "imagem" | "video";
  nome: string;
  url: string;
  driveId?: string;
  formato?: string;
  gancho?: string;
  texto?: string;
  titulo?: string;
  aprovada?: boolean | null;
};

const LIMITE_IMAGEM = 5 * 1024 * 1024;
const LIMITE_VIDEO = 16 * 1024 * 1024;
const LIMITE_DOC = 20 * 1024 * 1024;

async function baixarPeca(e: Entrega): Promise<{ bytes: Buffer; mime: string } | null> {
  const tentativas = [e.url];
  if (e.driveId) tentativas.push(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(e.driveId)}`);
  for (const url of tentativas) {
    try {
      const r = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(25_000) });
      const mime = (r.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!r.ok || !/^(image|video)\//.test(mime)) continue;
      const bytes = Buffer.from(await r.arrayBuffer());
      if (bytes.length > LIMITE_DOC) return null;
      return { bytes, mime };
    } catch {
      // tenta o próximo
    }
  }
  return null;
}

function legenda(e: Entrega, i: number, total: number): string {
  return [
    `*${i}/${total} · ${e.nome}*${e.formato ? ` (${e.formato})` : ""}`,
    e.gancho ? `Gancho: ${e.gancho}` : null,
    e.titulo ? `Título: ${e.titulo}` : null,
    e.texto ? `Texto: ${e.texto}` : null,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1024);
}

// Envia as peças de um pedido. Devolve um resumo para o modelo / o aviso.
export async function enviarPecas(numero: string, pedidoId: string, pecas?: string[]) {
  const p = await prisma.pedidoCriativo.findUnique({
    where: { id: pedidoId },
    select: { id: true, status: true, conceito: true, entregas: true, client: { select: { nomeRazaoSocial: true } } },
  });
  if (!p) throw new Error("Pedido de criativo não encontrado.");
  const todas = (Array.isArray(p.entregas) ? p.entregas : []) as unknown as Entrega[];
  const lista = pecas?.length ? todas.filter((e) => pecas.includes(e.id)) : todas;
  if (!lista.length) throw new Error("Esse pedido ainda não tem peças entregues.");
  const enviadas: string[] = [];
  const soLink: string[] = [];
  for (const [i, e] of lista.entries()) {
    const leg = legenda(e, i + 1, lista.length);
    const arq = await baixarPeca(e);
    try {
      if (!arq) throw new Error("sem arquivo");
      const tipo =
        /^image\/(jpeg|png)$/.test(arq.mime) && arq.bytes.length <= LIMITE_IMAGEM
          ? "image"
          : /^video\/(mp4|3gpp)$/.test(arq.mime) && arq.bytes.length <= LIMITE_VIDEO
            ? "video"
            : "document";
      const ext = arq.mime.split("/")[1] ?? "bin";
      const nomeArq = `${e.nome.replace(/[^\w.-]+/g, "_").slice(0, 60)}.${ext}`;
      const midiaId = await subirMidia(arq.bytes, arq.mime, nomeArq);
      await enviarMidia(numero, { tipo, id: midiaId, legenda: leg, nome: nomeArq });
      enviadas.push(e.id);
    } catch (err) {
      if (foraDaJanela(err)) throw err;
      // Sem arquivo direto (ex.: link do Drive fechado): manda o link.
      await enviarTexto(numero, `${leg}\n${e.url}`);
      soLink.push(e.id);
    }
  }
  return {
    pedido_id: p.id,
    cliente: p.client.nomeRazaoSocial,
    status: ROTULO_STATUS_CRIATIVO[p.status],
    conceito: p.conceito,
    pecas: lista.map((e, i) => ({ numero: i + 1, id: e.id, nome: e.nome, tipo: e.tipo })),
    enviadas_como_arquivo: enviadas.length,
    enviadas_como_link: soLink.length,
  };
}

function textoAviso(pedidoId: string, cliente: string, n: number) {
  return (
    `🎨 *Criativos prontos para validar*\n${cliente}: ${n} peça(s). (pedido ${pedidoId})\n\n` +
    "Me responda, por exemplo:\n• *aprovar todas*\n• *aprovar a 1 e a 3*\n• *ajuste: deixa o gancho mais direto*\n• *reprovar*\n\n" +
    "Aprovadas sobem PAUSADAS no NoBreakAds."
  );
}

// Chamado quando o agente Criativos entrega um pedido. Fora da janela de
// 24 h, o aviso fica guardado e sai na próxima mensagem do dono; um modelo
// aprovado (hello_world) avisa que tem novidade, no máximo 1 vez a cada 12 h.
export async function avisarCriativosProntos(pedidoId: string): Promise<string> {
  const cfg = await configOrquestrador();
  const numero = cfg.numeros[0];
  if (!cfg.ativo || !numero) return "orquestrador desligado";
  const p = await prisma.pedidoCriativo.findUnique({ where: { id: pedidoId }, select: { entregas: true, client: { select: { nomeRazaoSocial: true } } } });
  if (!p) return "pedido não encontrado";
  const n = Array.isArray(p.entregas) ? p.entregas.length : 0;
  const texto = textoAviso(pedidoId, p.client.nomeRazaoSocial, n);
  try {
    await enviarPecas(numero, pedidoId);
    const ids = await enviarTexto(numero, texto);
    await prisma.orquestradorMensagem.create({
      data: { wamid: ids[0] ?? null, direcao: "SAIDA", numero, texto, status: "ENVIADA", anexos: { aviso: "criativos", pedidoId } },
    });
    return "enviado";
  } catch (e) {
    if (!foraDaJanela(e)) throw e;
    await prisma.orquestradorMensagem.create({
      data: { direcao: "SAIDA", numero, texto, status: "AGUARDANDO_JANELA", anexos: { aviso: "criativos", pedidoId } },
    });
    const recente = await prisma.orquestradorMensagem.findFirst({
      where: { direcao: "SAIDA", tipo: "template", criadoEm: { gte: new Date(Date.now() - 12 * 3600_000) } },
    });
    if (!recente) {
      const nome = process.env.ORQUESTRADOR_MODELO_AVISO || "hello_world";
      const idioma = process.env.ORQUESTRADOR_MODELO_IDIOMA || "en_US";
      const wamid = await enviarModelo(numero, nome, idioma).catch(() => null);
      await prisma.orquestradorMensagem.create({
        data: { wamid, direcao: "SAIDA", numero, tipo: "template", texto: `[modelo ${nome}: tem novidade]`, status: wamid ? "ENVIADA" : "ERRO" },
      });
    }
    return "aguardando janela";
  }
}

// Avisos guardados: saem logo depois que o dono escreve (janela aberta).
export async function entregarAvisosGuardados(numero: string): Promise<number> {
  const guardados = await prisma.orquestradorMensagem.findMany({
    where: { direcao: "SAIDA", status: "AGUARDANDO_JANELA" },
    orderBy: { criadoEm: "asc" },
    take: 5,
  });
  let n = 0;
  for (const g of guardados) {
    const a = (g.anexos ?? {}) as { aviso?: string; pedidoId?: string };
    try {
      if (a.aviso === "criativos" && a.pedidoId) {
        const p = await prisma.pedidoCriativo.findUnique({ where: { id: a.pedidoId }, select: { status: true } });
        if (p?.status !== "PARA_APROVAR") {
          await prisma.orquestradorMensagem.update({ where: { id: g.id }, data: { status: "ERRO", erro: "pedido já resolvido no CRM" } });
          continue;
        }
        await enviarPecas(numero, a.pedidoId);
      }
      const ids = await enviarTexto(numero, g.texto);
      await prisma.orquestradorMensagem.update({ where: { id: g.id }, data: { status: "ENVIADA", wamid: ids[0] ?? null, criadoEm: new Date() } });
      n++;
    } catch (e) {
      await prisma.orquestradorMensagem.update({
        where: { id: g.id },
        data: { status: foraDaJanela(e) ? "AGUARDANDO_JANELA" : "ERRO", erro: e instanceof Error ? e.message.slice(0, 500) : String(e) },
      });
      if (foraDaJanela(e)) break;
    }
  }
  return n;
}
