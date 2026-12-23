// Cliente do NoBreakAds via MCP (Model Context Protocol) sobre HTTP — o mesmo
// endpoint que o conector usa. Fala JSON-RPC 2.0 no transporte "Streamable
// HTTP": initialize → (Mcp-Session-Id) → notifications/initialized →
// tools/call. A resposta pode vir como JSON ou como SSE (linhas "data:").
//
// Acesso: conexão OAuth feita no botão "Conectar à NoBreakAds" (tokens
// criptografados no banco, renovados sozinhos) — ver lib/nobreakads-oauth.ts.
// NOBREAKADS_MCP_URL é opcional (padrão: endpoint oficial).
import {
  mcpUrl,
  nobreakadsConectado,
  obterAccessToken,
  registrarEscoposFaltando,
} from "@/lib/nobreakads-oauth";

export { nobreakadsConectado };

const PROTOCOLO = "2025-06-18";
const TIMEOUT_MS = 15_000;

class NaoAutorizado extends Error {}

type JsonRpcResposta = {
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

// Extrai a resposta JSON-RPC com o id esperado de um corpo SSE.
function lerSSE(corpo: string, id: number): JsonRpcResposta | null {
  for (const evento of corpo.split(/\r?\n\r?\n/)) {
    const dados = evento
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!dados) continue;
    try {
      const msg = JSON.parse(dados) as JsonRpcResposta;
      if (msg && msg.id === id) return msg;
    } catch {
      // evento que não é JSON: ignora
    }
  }
  return null;
}

// O servidor marca textos vindos de usuários com ⟦untrusted_data⟧…⟦/untrusted_data⟧.
// Para o CRM é só dado: removemos os marcadores e ficamos com o conteúdo.
export function limparMarcadores(s: string): string {
  return s.replace(/⟦\/?untrusted_data⟧/g, "");
}

// Erro MCP_SCOPE_MISSING: o servidor diz qual escopo falta. Guardamos para o
// próximo "Reconectar" já pedir essa permissão.
async function anotarEscopoFaltando(texto: string) {
  if (!/SCOPE_MISSING|missing_scopes/i.test(texto)) return;
  const escopos = [...new Set(texto.match(/mcp:[a-z0-9:_-]+/gi) ?? [])];
  await registrarEscoposFaltando(escopos).catch(() => {});
}

export class SessaoMcp {
  private sessionId: string | null = null;
  private proximoId = 1;

  constructor(
    private readonly url: string,
    private readonly token: string
  ) {}

  private async post(corpo: object, timeoutMs = TIMEOUT_MS): Promise<Response> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${this.token}`,
      "MCP-Protocol-Version": PROTOCOLO,
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    return fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(corpo),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  private async rpc(method: string, params: object, timeoutMs?: number): Promise<unknown> {
    const id = this.proximoId++;
    const res = await this.post({ jsonrpc: "2.0", id, method, params }, timeoutMs);

    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;

    const texto = await res.text();
    if (res.status === 401)
      throw new NaoAutorizado(
        "NoBreakAds HTTP 401: acesso expirado ou revogado — reconecte em Integrações"
      );
    if (!res.ok) {
      const motivo =
        res.status === 403
          ? "sem permissão para esta ação (confira as permissões dadas na conexão)"
          : texto.slice(0, 200) || res.statusText;
      throw new Error(`NoBreakAds HTTP ${res.status}: ${motivo}`);
    }

    const tipo = res.headers.get("content-type") ?? "";
    let msg: JsonRpcResposta | null = null;
    if (tipo.includes("text/event-stream")) {
      msg = lerSSE(texto, id);
    } else {
      try {
        msg = JSON.parse(texto) as JsonRpcResposta;
      } catch {
        msg = null;
      }
    }
    if (!msg) throw new Error("NoBreakAds: resposta inválida do servidor");
    if (msg.error) {
      const dados = msg.error.data ? ` ${JSON.stringify(msg.error.data).slice(0, 500)}` : "";
      await anotarEscopoFaltando(`${msg.error.message ?? ""}${dados}`);
      throw new Error(`NoBreakAds: ${msg.error.message ?? "erro desconhecido"}${dados}`);
    }
    return msg.result;
  }

  async iniciar(): Promise<void> {
    await this.rpc("initialize", {
      protocolVersion: PROTOCOLO,
      capabilities: {},
      clientInfo: { name: "crm-focus-digital", version: "1.0.0" },
    });
    // Notificação: sem id, o servidor responde 202 sem corpo.
    const res = await this.post({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    await res.body?.cancel().catch(() => {});
  }

  async listarFerramentas(): Promise<string[]> {
    const nomes: string[] = [];
    let cursor: string | undefined;
    do {
      const r = (await this.rpc("tools/list", cursor ? { cursor } : {})) as {
        tools?: { name: string }[];
        nextCursor?: string;
      };
      for (const t of r?.tools ?? []) nomes.push(t.name);
      cursor = r?.nextCursor;
    } while (cursor && nomes.length < 2000);
    return nomes;
  }

  // Descrição e parâmetros de algumas tools (o Orquestrador consulta antes de
  // chamar uma tool do NoBreakAds que ainda não conhece).
  async definicoes(nomes: string[]): Promise<{ name: string; description?: string; inputSchema?: unknown }[]> {
    const out: { name: string; description?: string; inputSchema?: unknown }[] = [];
    let cursor: string | undefined;
    let voltas = 0;
    do {
      const r = (await this.rpc("tools/list", cursor ? { cursor } : {})) as {
        tools?: { name: string; description?: string; inputSchema?: unknown }[];
        nextCursor?: string;
      };
      for (const t of r?.tools ?? []) if (nomes.includes(t.name)) out.push(t);
      cursor = r?.nextCursor;
    } while (cursor && out.length < nomes.length && ++voltas < 50);
    return out;
  }

  // Chama uma tool e devolve o conteúdo de texto já convertido de JSON quando
  // possível. Erro da tool (isError) vira exceção com a mensagem dela.
  async chamar<T = unknown>(nome: string, args: object, timeoutMs?: number): Promise<T> {
    const result = (await this.rpc(
      "tools/call",
      { name: nome, arguments: args },
      timeoutMs
    )) as {
      content?: { type: string; text?: string }[];
      structuredContent?: unknown;
      isError?: boolean;
    };

    const texto = limparMarcadores(
      (result?.content ?? [])
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text)
        .join("\n")
    );
    if (result?.isError) await anotarEscopoFaltando(texto);
    if (result?.isError)
      throw new Error(`NoBreakAds (${nome}): ${texto.slice(0, 300) || "erro"}`);

    if (result?.structuredContent !== undefined)
      return result.structuredContent as T;
    try {
      return JSON.parse(texto) as T;
    } catch {
      return texto as T;
    }
  }
}

export async function abrirSessao(): Promise<SessaoMcp> {
  const token = await obterAccessToken();
  if (!token) throw new Error("NoBreakAds não conectado (Integrações → Conectar)");
  try {
    const s = new SessaoMcp(mcpUrl(), token);
    await s.iniciar();
    return s;
  } catch (e) {
    if (!(e instanceof NaoAutorizado)) throw e;
    // Token pode ter expirado antes do previsto: renova uma vez e tenta de novo.
    const novo = await obterAccessToken(true);
    if (!novo || novo === token) throw e;
    const s = new SessaoMcp(mcpUrl(), novo);
    await s.iniciar();
    return s;
  }
}

export type VisaoAgencia = {
  totalClients?: number;
  activeAutomations?: number;
  successRate?: number;
  automationsExecuted?: { last7Days?: number; last30Days?: number };
  // Preenchidos pelo teste de conexão (tools/list com o token atual)
  ferramentas?: number;
  escritaDisponivel?: string[];
};

// Ferramentas que o CRM usa para cadastrar e pausar clientes.
export const FERRAMENTAS_ESCRITA = ["create_client", "set_client_active"] as const;

// Teste da conexão (botão em Integrações): visão geral da agência + quais
// ferramentas o token atual enxerga (confirma o acesso antes de alterar dados).
export async function testarConexaoNb(): Promise<VisaoAgencia> {
  const s = await abrirSessao();
  const visao = (await s.chamar<VisaoAgencia>("get_agency_overview", {})) ?? {};
  try {
    const nomes = await s.listarFerramentas();
    return {
      ...visao,
      ferramentas: nomes.length,
      escritaDisponivel: FERRAMENTAS_ESCRITA.filter((f) => nomes.includes(f)),
    };
  } catch {
    return visao;
  }
}

// ---------------------------------------------------------------------------
// Operações usadas pelo CRM
// ---------------------------------------------------------------------------

// Normaliza nomes para comparação: sem acento, minúsculo, espaços únicos.
export function normalizarNome(s: string): string {
  return limparMarcadores(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type ClienteNb = { id: string; trade_name: string; is_active: boolean };

// Todos os clientes da agência no NoBreakAds (ativos e inativos), paginado.
export async function listarClientesNb(): Promise<ClienteNb[]> {
  const s = await abrirSessao();
  const todos: ClienteNb[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await s.chamar<{ data?: ClienteNb[]; meta?: { total_pages?: number } }>(
      "list_clients",
      { limit: 100, page }
    );
    const lote = r?.data ?? [];
    for (const c of lote) {
      if (c?.id) todos.push({ ...c, trade_name: limparMarcadores(String(c.trade_name ?? "")) });
    }
    if (lote.length === 0 || page >= (r?.meta?.total_pages ?? 1)) break;
  }
  return todos;
}

const PALAVRAS_VAZIAS = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "ltda", "me", "eireli"]);

// Pontua o quanto dois nomes se parecem: cada palavra de um que aparece no
// outro (ignorando acento, espaço e pontuação) soma; palavras longas pesam mais.
export function semelhancaNome(a: string, b: string): number {
  const palavras = (s: string) =>
    normalizarNome(s)
      .replace(/[^a-z0-9 ]/g, " ")
      .split(" ")
      .filter((p) => p.length >= 2 && !PALAVRAS_VAZIAS.has(p));
  const junto = (s: string) => normalizarNome(s).replace(/[^a-z0-9]/g, "");
  const pa = palavras(a);
  const pb = palavras(b);
  const ja = junto(a);
  const jb = junto(b);
  let pontos = 0;
  for (const p of pa) if (jb.includes(p)) pontos += p.length >= 4 ? 2 : 1;
  for (const p of pb) if (ja.includes(p)) pontos += p.length >= 4 ? 2 : 1;
  return pontos;
}

// Procura um cliente pelo nome. `exato` só é preenchido se o nome bater
// exatamente (ignorando acento/maiúsculas) — evita vincular ao cliente errado.
// `parecidos` são os demais resultados da busca (para não criar duplicado).
export async function buscarClientesNb(
  nome: string
): Promise<{ exato: ClienteNb | null; parecidos: ClienteNb[] }> {
  const s = await abrirSessao();
  const r = await s.chamar<{ data?: ClienteNb[] }>("list_clients", {
    search: nome.trim(),
    limit: 20,
  });
  const alvo = normalizarNome(nome);
  const todos = (r?.data ?? []).map((c) => ({
    ...c,
    trade_name: limparMarcadores(c.trade_name),
  }));
  const exato = todos.find((c) => normalizarNome(c.trade_name) === alvo) ?? null;
  return { exato, parecidos: todos.filter((c) => c !== exato) };
}

export async function buscarClienteNb(nome: string): Promise<ClienteNb | null> {
  return (await buscarClientesNb(nome)).exato;
}

export type NovoClienteNb = {
  trade_name: string;
  legal_name?: string;
  description?: string;
  whatsapp?: string; // +55...
};

export async function criarClienteNb(dados: NovoClienteNb): Promise<string> {
  const s = await abrirSessao();
  const args: Record<string, string> = { trade_name: dados.trade_name };
  if (dados.legal_name) args.legal_name = dados.legal_name;
  if (dados.description) args.description = dados.description.slice(0, 1000);
  if (dados.whatsapp) args.whatsapp = dados.whatsapp;

  const r = await s.chamar<{ id?: string; data?: { id?: string } }>(
    "create_client",
    args
  );
  const id = r?.id ?? r?.data?.id;
  if (!id) throw new Error("NoBreakAds: cadastro sem id na resposta");
  return id;
}

// Ativa/desativa. Desativar exige 2 chamadas: a 1ª devolve um confirm_token
// (não executa nada) e a 2ª, com o token, executa. A ação no CRM (mover o
// cliente para a etapa de pausa) é a confirmação do usuário.
export async function definirAtivoNb(id: string, ativo: boolean): Promise<void> {
  const s = await abrirSessao();
  const r = await s.chamar<{ status?: string; confirm_token?: string }>(
    "set_client_active",
    { id, is_active: ativo }
  );
  if (r?.status === "confirmation_required" || r?.confirm_token) {
    if (!r.confirm_token)
      throw new Error("NoBreakAds: confirmação pedida sem confirm_token");
    await s.chamar("set_client_active", {
      id,
      is_active: ativo,
      confirm_token: r.confirm_token,
    });
  }
}
