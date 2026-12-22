// API oficial do WhatsApp (Cloud API da Meta), usada pelo Orquestrador.
// Credenciais só nas variáveis de ambiente da Vercel:
//   WHATSAPP_TOKEN            token de acesso (usuário do sistema do Business)
//   WHATSAPP_PHONE_NUMBER_ID  id do número que envia
//   WHATSAPP_WABA_ID          id da conta do WhatsApp Business
//   WHATSAPP_APP_SECRET       chave secreta do app (confere a assinatura do webhook)
//   WHATSAPP_VERIFY_TOKEN     texto que você escolhe para a Meta validar o webhook
import { createHmac, timingSafeEqual } from "node:crypto";

const VERSAO = () => process.env.WHATSAPP_GRAPH_VERSION || "v23.0";
const BASE = () => (process.env.WHATSAPP_GRAPH_URL || "https://graph.facebook.com").replace(/\/$/, "");
const LIMITE_TEXTO = 4000; // a Meta aceita 4096 caracteres por mensagem

export type StatusConfig = {
  token: boolean;
  numeroId: boolean;
  wabaId: boolean;
  appSecret: boolean;
  verifyToken: boolean;
  pronto: boolean;
};

export function statusConfigWhatsapp(): StatusConfig {
  const c = {
    token: Boolean(process.env.WHATSAPP_TOKEN),
    numeroId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),
    wabaId: Boolean(process.env.WHATSAPP_WABA_ID),
    appSecret: Boolean(process.env.WHATSAPP_APP_SECRET),
    verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
  };
  return { ...c, pronto: c.token && c.numeroId && c.appSecret && c.verifyToken };
}

// Webhook: a Meta assina o corpo com HMAC-SHA256 usando a chave secreta do app.
// Sem a chave configurada, nada é aceito.
export function assinaturaValida(corpo: string, cabecalho: string | null): boolean {
  const segredo = process.env.WHATSAPP_APP_SECRET;
  if (!segredo || !cabecalho?.startsWith("sha256=")) return false;
  const esperado = createHmac("sha256", segredo).update(corpo, "utf8").digest();
  let recebido: Buffer;
  try {
    recebido = Buffer.from(cabecalho.slice(7), "hex");
  } catch {
    return false;
  }
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

export function verificacaoWebhook(params: URLSearchParams): string | null {
  const esperado = process.env.WHATSAPP_VERIFY_TOKEN;
  if (!esperado) return null;
  if (params.get("hub.mode") !== "subscribe") return null;
  const t = params.get("hub.verify_token") ?? "";
  const a = Buffer.from(t);
  const b = Buffer.from(esperado);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return params.get("hub.challenge");
}

// ---------------------------------------------------------------------------
// Números: a Meta entrega o wa_id só com dígitos. Celular do Brasil às vezes
// chega sem o 9 (55 + DDD + 8 dígitos); tratamos os dois jeitos como iguais.
// ---------------------------------------------------------------------------
export function digitos(s: string): string {
  return s.replace(/\D/g, "");
}

function variantesBR(n: string): string[] {
  const d = digitos(n);
  if (!d.startsWith("55")) return [d];
  if (d.length === 13 && d[4] === "9") return [d, d.slice(0, 4) + d.slice(5)];
  if (d.length === 12) return [d, d.slice(0, 4) + "9" + d.slice(4)];
  return [d];
}

export function mesmoNumero(a: string, b: string): boolean {
  const va = variantesBR(a);
  return variantesBR(b).some((x) => x.length >= 10 && va.includes(x));
}

export function listaNumeros(texto: string): string[] {
  return texto
    .split(/[,;\n]/)
    .map((x) => digitos(x))
    .filter((x) => x.length >= 10 && x.length <= 15);
}

export function numeroAutorizado(numero: string, lista: string[]): boolean {
  return lista.some((n) => mesmoNumero(n, numero));
}

// ---------------------------------------------------------------------------
// Entrada: mensagens e status do corpo do webhook
// ---------------------------------------------------------------------------
export type MensagemRecebida = {
  wamid: string;
  de: string;
  tipo: string;
  texto: string | null;
  ts: number;
  numeroId: string | null;
};

export type StatusRecebido = {
  wamid: string;
  status: string;
  para: string;
  erro: string | null;
};

type Corpo = {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        messages?: {
          id?: string;
          from?: string;
          type?: string;
          timestamp?: string;
          text?: { body?: string };
          button?: { text?: string };
          interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
        }[];
        statuses?: {
          id?: string;
          status?: string;
          recipient_id?: string;
          errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
        }[];
      };
    }[];
  }[];
};

export function lerWebhook(corpo: unknown): { mensagens: MensagemRecebida[]; status: StatusRecebido[] } {
  const c = (corpo ?? {}) as Corpo;
  const mensagens: MensagemRecebida[] = [];
  const status: StatusRecebido[] = [];
  if (c.object !== "whatsapp_business_account") return { mensagens, status };
  for (const e of c.entry ?? [])
    for (const ch of e.changes ?? []) {
      if (ch.field && ch.field !== "messages") continue;
      const v = ch.value ?? {};
      const numeroId = v.metadata?.phone_number_id ?? null;
      for (const m of v.messages ?? []) {
        if (!m.id || !m.from) continue;
        const texto =
          m.type === "text"
            ? m.text?.body ?? null
            : m.type === "button"
              ? m.button?.text ?? null
              : m.type === "interactive"
                ? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null
                : null;
        mensagens.push({ wamid: m.id, de: digitos(m.from), tipo: m.type ?? "desconhecido", texto, ts: Number(m.timestamp ?? 0), numeroId });
      }
      for (const s of v.statuses ?? []) {
        if (!s.id || !s.status) continue;
        const er = s.errors?.[0];
        status.push({
          wamid: s.id,
          status: s.status,
          para: digitos(s.recipient_id ?? ""),
          erro: er ? `${er.code ?? ""} ${er.title ?? er.message ?? ""}${er.error_data?.details ? ` — ${er.error_data.details}` : ""}`.trim() : null,
        });
      }
    }
  return { mensagens, status };
}

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------
export class ErroWhatsapp extends Error {
  constructor(
    message: string,
    readonly codigo?: number
  ) {
    super(message);
  }
}

async function postar(corpo: object): Promise<{ wamid: string | null }> {
  const token = process.env.WHATSAPP_TOKEN;
  const numeroId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !numeroId) throw new ErroWhatsapp("WhatsApp não configurado (WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID).");
  const res = await fetch(`${BASE()}/${VERSAO()}/${numeroId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...corpo }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { message?: string; code?: number; error_data?: { details?: string } };
  };
  if (!res.ok || j.error) {
    const e = j.error;
    const detalhe = e?.error_data?.details ? ` — ${e.error_data.details}` : "";
    throw new ErroWhatsapp(`Meta ${res.status}: ${e?.message ?? res.statusText}${detalhe}`, e?.code);
  }
  return { wamid: j.messages?.[0]?.id ?? null };
}

// Divide textos longos em partes, de preferência em quebras de parágrafo.
export function partes(texto: string, limite = LIMITE_TEXTO): string[] {
  const t = texto.trim();
  if (t.length <= limite) return t ? [t] : [];
  const out: string[] = [];
  let resto = t;
  while (resto.length > limite) {
    let corte = resto.lastIndexOf("\n\n", limite);
    if (corte < limite * 0.5) corte = resto.lastIndexOf("\n", limite);
    if (corte < limite * 0.5) corte = resto.lastIndexOf(" ", limite);
    if (corte < limite * 0.5) corte = limite;
    out.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) out.push(resto);
  return out;
}

export async function enviarTexto(para: string, texto: string): Promise<string[]> {
  const ids: string[] = [];
  for (const p of partes(texto)) {
    const r = await postar({ recipient_type: "individual", to: digitos(para), type: "text", text: { body: p, preview_url: false } });
    if (r.wamid) ids.push(r.wamid);
  }
  return ids;
}

// Modelo aprovado (ex.: hello_world, em inglês nos números de teste). É o
// único jeito de começar a conversa fora da janela de 24 horas.
export async function enviarModelo(para: string, nome = "hello_world", idioma = "en_US"): Promise<string | null> {
  const r = await postar({ to: digitos(para), type: "template", template: { name: nome, language: { code: idioma } } });
  return r.wamid;
}

// Marca como lida e mostra "digitando…" enquanto o Orquestrador pensa.
// Melhor esforço: falha aqui não atrapalha a resposta.
export async function marcarLidaDigitando(wamid: string): Promise<void> {
  try {
    await postar({ status: "read", message_id: wamid, typing_indicator: { type: "text" } });
  } catch {
    try {
      await postar({ status: "read", message_id: wamid });
    } catch {
      // ignora
    }
  }
}

// Erro 131047: passou das 24 horas desde a última mensagem do dono.
export function foraDaJanela(e: unknown): boolean {
  return e instanceof ErroWhatsapp && (e.codigo === 131047 || /131047|re-engagement|24 hours/i.test(e.message));
}
