// Servidor OAuth 2.1 do CRM, para o conector no Claude (e outros clientes
// MCP). Fluxo: registro dinâmico do app (RFC 7591) → /oauth/autorizar (login
// do CRM + "Permitir") → código de uso único com PKCE S256 → /api/oauth/token
// (token de acesso de 1 h + token de renovação que gira a cada uso).
// No banco ficam só hashes SHA-256 dos códigos e tokens.
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";

export const ESCOPO = "crm";
const ACESSO_MS = 60 * 60 * 1000; // 1 h
const RENOVACAO_MS = 90 * 24 * 60 * 60 * 1000; // 90 dias
const CODIGO_MS = 10 * 60 * 1000; // 10 min

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const aleatorio = (bytes = 32) => randomBytes(bytes).toString("base64url");

export class ErroOAuth extends Error {
  constructor(
    public codigo: string,
    descricao: string,
    public status = 400
  ) {
    super(descricao);
  }
}

// Endereço público do CRM a partir da requisição (Vercel manda o host certo
// em x-forwarded-host; vale para o domínio próprio e para o .vercel.app).
export function origemDe(headers: Headers, url?: string): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  const proto = headers.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  if (host) return `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
  return new URL(url ?? "http://localhost").origin;
}

export function metadadosServidor(origem: string) {
  return {
    issuer: origem,
    authorization_endpoint: `${origem}/oauth/autorizar`,
    token_endpoint: `${origem}/api/oauth/token`,
    registration_endpoint: `${origem}/api/oauth/registrar`,
    scopes_supported: [ESCOPO],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    service_documentation: `${origem}/integracoes`,
  };
}

export function metadadosRecurso(origem: string) {
  return {
    resource: `${origem}/api/mcp`,
    authorization_servers: [origem],
    scopes_supported: [ESCOPO],
    bearer_methods_supported: ["header"],
    resource_name: "CRM Focus Digital",
  };
}

// --- Registro dinâmico -------------------------------------------------------

// Só https, ou http em localhost (apps rodando no computador).
function redirectValido(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function registrarApp(corpo: unknown) {
  const c = (corpo ?? {}) as { redirect_uris?: unknown; client_name?: unknown };
  const uris = Array.isArray(c.redirect_uris) ? c.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || !uris.every(redirectValido))
    throw new ErroOAuth("invalid_redirect_uri", "Informe redirect_uris https válidos.");
  const nome = typeof c.client_name === "string" && c.client_name.trim() ? c.client_name.trim().slice(0, 100) : "App sem nome";
  const app = await prisma.oAuthApp.create({
    data: { clientId: `crm_${aleatorio(18)}`, nome, redirectUris: uris },
  });
  return {
    client_id: app.clientId,
    client_id_issued_at: Math.floor(app.criadoEm.getTime() / 1000),
    client_name: app.nome,
    redirect_uris: app.redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: ESCOPO,
  };
}

// --- Autorização ------------------------------------------------------------

export type PedidoAutorizacao = {
  clientId: string;
  redirectUri: string;
  state: string | null;
  challenge: string;
  resource: string | null;
};

// Valida o pedido vindo do app. Erros de app/redirect não podem voltar para o
// redirect (pode ser malicioso): a tela mostra o erro.
export async function validarPedido(p: Record<string, string | undefined>) {
  const app = p.client_id ? await prisma.oAuthApp.findUnique({ where: { clientId: p.client_id } }) : null;
  if (!app) throw new ErroOAuth("invalid_client", "Aplicativo não registrado. Remova e adicione o conector de novo.");
  const redirectUri = p.redirect_uri ?? (app.redirectUris.length === 1 ? app.redirectUris[0] : "");
  if (!app.redirectUris.includes(redirectUri))
    throw new ErroOAuth("invalid_request", "Endereço de retorno não registrado para este aplicativo.");
  if (p.response_type !== "code")
    throw new ErroOAuth("unsupported_response_type", "Tipo de resposta não suportado.");
  if (!p.code_challenge || p.code_challenge_method !== "S256")
    throw new ErroOAuth("invalid_request", "PKCE S256 é obrigatório.");
  return {
    app,
    pedido: {
      clientId: app.clientId,
      redirectUri,
      state: p.state ?? null,
      challenge: p.code_challenge,
      resource: p.resource ?? null,
    } satisfies PedidoAutorizacao,
  };
}

export async function emitirCodigo(pedido: PedidoAutorizacao, userId: string): Promise<string> {
  const app = await prisma.oAuthApp.findUnique({ where: { clientId: pedido.clientId } });
  if (!app || !app.redirectUris.includes(pedido.redirectUri))
    throw new ErroOAuth("invalid_request", "Pedido inválido.");
  const codigo = aleatorio();
  await prisma.oAuthCodigo.create({
    data: {
      codigoHash: sha256(codigo),
      appId: app.id,
      userId,
      redirectUri: pedido.redirectUri,
      challenge: pedido.challenge,
      escopo: ESCOPO,
      resource: pedido.resource,
      expiraEm: new Date(Date.now() + CODIGO_MS),
    },
  });
  return codigo;
}

export function urlRetorno(redirectUri: string, params: Record<string, string | null | undefined>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

// --- Tokens -----------------------------------------------------------------

async function novosTokens() {
  const access = aleatorio();
  const refresh = aleatorio();
  return {
    access,
    refresh,
    dados: {
      accessHash: sha256(access),
      refreshHash: sha256(refresh),
      escopo: ESCOPO,
      accessExpiraEm: new Date(Date.now() + ACESSO_MS),
      refreshExpiraEm: new Date(Date.now() + RENOVACAO_MS),
    },
  };
}

function resposta(access: string, refresh: string) {
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACESSO_MS / 1000,
    refresh_token: refresh,
    scope: ESCOPO,
  };
}

export async function trocarCodigo(p: Record<string, string | undefined>) {
  if (!p.code || !p.code_verifier) throw new ErroOAuth("invalid_request", "code e code_verifier são obrigatórios.");
  const cod = await prisma.oAuthCodigo.findUnique({
    where: { codigoHash: sha256(p.code) },
    include: { app: true },
  });
  if (!cod || cod.usadoEm || cod.expiraEm < new Date())
    throw new ErroOAuth("invalid_grant", "Código inválido, expirado ou já usado.");
  if (p.client_id && p.client_id !== cod.app.clientId)
    throw new ErroOAuth("invalid_grant", "Código de outro aplicativo.");
  if (p.redirect_uri && p.redirect_uri !== cod.redirectUri)
    throw new ErroOAuth("invalid_grant", "redirect_uri diferente do usado na autorização.");
  const desafio = createHash("sha256").update(p.code_verifier).digest("base64url");
  if (desafio !== cod.challenge) throw new ErroOAuth("invalid_grant", "PKCE inválido.");

  // Uso único, mesmo com duas trocas simultâneas.
  const marcado = await prisma.oAuthCodigo.updateMany({
    where: { id: cod.id, usadoEm: null },
    data: { usadoEm: new Date() },
  });
  if (marcado.count !== 1) throw new ErroOAuth("invalid_grant", "Código já usado.");

  const t = await novosTokens();
  await prisma.oAuthToken.create({ data: { ...t.dados, appId: cod.appId, userId: cod.userId } });
  return resposta(t.access, t.refresh);
}

export async function renovarToken(p: Record<string, string | undefined>) {
  if (!p.refresh_token) throw new ErroOAuth("invalid_request", "refresh_token é obrigatório.");
  const atual = await prisma.oAuthToken.findUnique({
    where: { refreshHash: sha256(p.refresh_token) },
    include: { app: true },
  });
  if (!atual || atual.revogadoEm || !atual.refreshExpiraEm || atual.refreshExpiraEm < new Date())
    throw new ErroOAuth("invalid_grant", "Acesso expirado ou revogado. Conecte de novo.");
  if (p.client_id && p.client_id !== atual.app.clientId)
    throw new ErroOAuth("invalid_grant", "Token de outro aplicativo.");

  // Gira os dois tokens; o refresh antigo deixa de valer.
  const t = await novosTokens();
  const r = await prisma.oAuthToken.updateMany({
    where: { id: atual.id, refreshHash: atual.refreshHash, revogadoEm: null },
    data: t.dados,
  });
  if (r.count !== 1) throw new ErroOAuth("invalid_grant", "Token de renovação já usado.");
  return resposta(t.access, t.refresh);
}

// Usuário dono do token de acesso (ou null se inválido/expirado/revogado).
export async function usuarioDoToken(authorization: string | null) {
  const token = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
  if (!token) return null;
  const t = await prisma.oAuthToken.findUnique({
    where: { accessHash: sha256(token) },
    select: {
      id: true,
      revogadoEm: true,
      accessExpiraEm: true,
      ultimoUsoEm: true,
      user: { select: { id: true, nome: true, email: true } },
    },
  });
  if (!t || t.revogadoEm || t.accessExpiraEm < new Date()) return null;
  // Último uso (para a tela de conexões), no máximo uma escrita a cada 5 min.
  if (!t.ultimoUsoEm || Date.now() - t.ultimoUsoEm.getTime() > 5 * 60_000)
    await prisma.oAuthToken.update({ where: { id: t.id }, data: { ultimoUsoEm: new Date() } }).catch(() => {});
  return t.user;
}
