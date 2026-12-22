// Chamada ao Claude pelo AI Gateway da Vercel (formato Messages da Anthropic).
// Na Vercel a autenticação é automática (token OIDC do projeto); fora dela,
// use AI_GATEWAY_API_KEY. Nenhuma chave fica no código.
import { getVercelOidcToken } from "@vercel/functions/oidc";

const URL_GATEWAY = () => `${baseGateway()}/v1/messages`;

export const modeloOrquestrador = () => process.env.ORQUESTRADOR_MODELO || "anthropic/claude-sonnet-5";
export const modeloTranscricao = () => process.env.ORQUESTRADOR_TRANSCRICAO || "openai/gpt-transcribe";
const baseGateway = () => (process.env.AI_GATEWAY_URL || "https://ai-gateway.vercel.sh").replace(/\/$/, "");

export async function credencialGateway(): Promise<string | null> {
  if (process.env.AI_GATEWAY_API_KEY) return process.env.AI_GATEWAY_API_KEY;
  try {
    return await getVercelOidcToken();
  } catch {
    return process.env.VERCEL_OIDC_TOKEN || null;
  }
}

export type Bloco =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string }; title?: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export type Mensagem = { role: "user" | "assistant"; content: string | Bloco[] };

export type DefFerramenta = { name: string; description: string; input_schema: Record<string, unknown> };

export type RespostaModelo = {
  content: Bloco[];
  stop_reason: string | null;
  usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
};

export class ErroIA extends Error {}

export async function chamarModelo(opts: {
  credencial: string;
  sistema: string;
  ferramentas: DefFerramenta[];
  mensagens: Mensagem[];
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<RespostaModelo> {
  // Cache do prompt: sistema + ferramentas mudam pouco, então ficam guardados
  // e as próximas chamadas custam ~10% nessa parte.
  const ferramentas = opts.ferramentas.map((f, i) =>
    i === opts.ferramentas.length - 1 ? { ...f, cache_control: { type: "ephemeral" } } : f
  );
  const res = await fetch(URL_GATEWAY(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.credencial}`,
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: modeloOrquestrador(),
      max_tokens: opts.maxTokens ?? 2000,
      system: [{ type: "text", text: opts.sistema, cache_control: { type: "ephemeral" } }],
      ...(ferramentas.length ? { tools: ferramentas } : {}),
      messages: opts.mensagens,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 40_000),
  });
  const j = (await res.json().catch(() => null)) as (RespostaModelo & { error?: { message?: string; type?: string } }) | null;
  if (!res.ok || !j || j.error) {
    const msg = j?.error?.message ?? res.statusText;
    if (res.status === 401 || res.status === 403) throw new ErroIA(`AI Gateway recusou o acesso (${res.status}): ${msg}`);
    if (res.status === 402 || /credit|insufficient|balance/i.test(msg)) throw new ErroIA(`AI Gateway sem crédito: ${msg}`);
    throw new ErroIA(`AI Gateway ${res.status}: ${msg}`);
  }
  return j;
}

// Áudio do WhatsApp (ogg/opus) → texto, pelo modelo de transcrição do Gateway.
export async function transcrever(opts: { credencial: string; bytes: Buffer; mime: string }): Promise<string> {
  const res = await fetch(`${baseGateway()}/v4/ai/transcription-model`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.credencial}`,
      "ai-gateway-protocol-version": "0.0.1",
      "ai-transcription-model-specification-version": "4",
      "ai-model-id": modeloTranscricao(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ audio: opts.bytes.toString("base64"), mediaType: opts.mime || "audio/ogg" }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const j = (await res.json().catch(() => null)) as { text?: string; error?: { message?: string } | string } | null;
  if (!res.ok || !j || typeof j.text !== "string") {
    const msg = typeof j?.error === "string" ? j.error : j?.error?.message ?? res.statusText;
    throw new ErroIA(`Transcrição ${res.status}: ${msg}`);
  }
  return j.text.trim();
}
