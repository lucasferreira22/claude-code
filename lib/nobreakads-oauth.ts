// Conexão OAuth com o NoBreakAds ("Conectar à NoBreakAds"), seguindo a
// especificação de autorização do MCP:
//  1. Descobre o servidor de autorização a partir do endpoint MCP
//     (/.well-known/oauth-protected-resource → /.well-known/oauth-authorization-server).
//  2. Registra o CRM como cliente (registro dinâmico) — ou usa
//     NOBREAKADS_CLIENT_ID se o NoBreakAds fornecer um.
//  3. Login do usuário com PKCE (S256) e volta em /api/nobreakads/callback.
//  4. Guarda access/refresh token criptografados e renova sozinho.
import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cifrar, decifrar } from "@/lib/cripto";

const ID = "nobreakads";
const URL_MCP_PADRAO = "https://mcp.nobreakads.com/api/mcp";
export const CALLBACK_PATH = "/api/nobreakads/callback";
const TIMEOUT_MS = 15_000;

export function mcpUrl(): string {
  return (
    process.env.NOBREAKADS_RESOURCE?.trim() ||
    process.env.NOBREAKADS_MCP_URL?.trim() ||
    URL_MCP_PADRAO
  );
}

// Permissões pedidas no login (pedido do dono):
//  - leitura + escrita em clientes (cadastrar e ativar/desativar);
//  - escrita em campanhas/anúncios, para o botão "Aplicar" do Gestor IA;
//  - escrita em automações e em conversas (WhatsApp).
// Os nomes exatos vêm da lista que o próprio NoBreakAds publica
// (scopes_supported) e, se uma ação falhar por falta de permissão, do escopo
// que o servidor disser que falta (missing_scopes). NOBREAKADS_SCOPE
// substitui tudo.
export const ESCOPO_ESCRITA_CLIENTES = "mcp:write:clientes";
// Nome confirmado pelo suporte do NoBreakAds: entra sempre.
const ESCOPO_ESCRITA_AUTOMACOES = "mcp:write:automacoes";
const ESCRITA_CAMPANHAS =
  /camp|anunc|\bads\b|adsmgr|gads|gerenc|trafeg|midia|google|meta/i;
const ESCRITA_EXTRAS = /automa|convers|whats|mensag/i;

export function escoposDeCampanha(disponiveis: string[] | undefined): string[] {
  return (disponiveis ?? []).filter(
    (s) => s.startsWith("mcp:write:") && ESCRITA_CAMPANHAS.test(s.slice("mcp:write:".length))
  );
}

function escoposExtras(disponiveis: string[] | undefined): string[] {
  return (disponiveis ?? []).filter(
    (s) => s.startsWith("mcp:write:") && ESCRITA_EXTRAS.test(s.slice("mcp:write:".length))
  );
}

function escopoPedido(meta: Metadados, faltando: string[] = []): string {
  const env = process.env.NOBREAKADS_SCOPE?.trim();
  const base = env
    ? env.split(/\s+/)
    : ["mcp:read", ESCOPO_ESCRITA_CLIENTES, ESCOPO_ESCRITA_AUTOMACOES];
  const extras = env ? [] : [...escoposDeCampanha(meta.scopes), ...escoposExtras(meta.scopes)];
  return [...new Set([...base, ...extras, ...faltando])].join(" ");
}

// Guarda o escopo que o servidor disse faltar (erro MCP_SCOPE_MISSING): o
// próximo "Reconectar" já pede essa permissão.
export async function registrarEscoposFaltando(escopos: string[]) {
  const validos = escopos.filter((e) => /^mcp:[a-z0-9:_-]{1,60}$/i.test(e));
  if (!validos.length) return;
  const l = await linha();
  if (!l) return;
  const meta = (l.metadados as Record<string, unknown> | null) ?? {};
  const atuais = (meta.escopos_faltando as string[] | undefined) ?? [];
  await prisma.integracao.update({
    where: { id: ID },
    data: {
      metadados: {
        ...meta,
        escopos_faltando: [...new Set([...atuais, ...validos])],
      } as Prisma.InputJsonValue,
    },
  });
}

// O CRM pode cadastrar/pausar clientes lá? Usa o escopo devolvido na troca
// do código. Sem informação de escopo (token fixo), tenta e deixa o servidor
// decidir.
export async function podeEscreverClientes(): Promise<boolean> {
  const st = await statusConexao();
  if (!st.conectado) return false;
  if (!st.escopo) return true;
  const escopos = st.escopo.split(/\s+/);
  return escopos.includes(ESCOPO_ESCRITA_CLIENTES) || escopos.includes("mcp:write");
}

export type Metadados = {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  resource: string;
  scopes?: string[];
  token_auth_methods?: string[];
};

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// URLs "bem conhecidas" com o caminho inserido após /.well-known/<nome>
// (RFC 8414 / RFC 9728) e, por último, na raiz.
function wellKnown(base: string, nome: string): string[] {
  const u = new URL(base);
  const caminho = u.pathname.replace(/\/$/, "");
  const urls = [];
  if (caminho) urls.push(`${u.origin}/.well-known/${nome}${caminho}`);
  urls.push(`${u.origin}/.well-known/${nome}`);
  return urls;
}

// Lê o "resource_metadata" do WWW-Authenticate de um 401 do MCP (fallback).
async function prmDoDesafio(mcp: string): Promise<string | null> {
  try {
    const res = await fetch(mcp, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const h = res.headers.get("www-authenticate") ?? "";
    return /resource_metadata="([^"]+)"/i.exec(h)?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function descobrir(): Promise<Metadados> {
  const mcp = mcpUrl();

  // 1) Metadados do recurso protegido (onde fica o servidor de autorização).
  let prm: Record<string, unknown> | null = null;
  for (const u of wellKnown(mcp, "oauth-protected-resource")) {
    prm = await getJson(u);
    if (prm) break;
  }
  if (!prm) {
    const u = await prmDoDesafio(mcp);
    if (u) prm = await getJson(u);
  }
  const servidores = (prm?.authorization_servers as string[] | undefined) ?? [];
  const issuer = servidores[0] ?? new URL(mcp).origin;

  // 2) Metadados do servidor de autorização (OAuth ou OpenID).
  let as: Record<string, unknown> | null = null;
  for (const u of [
    ...wellKnown(issuer, "oauth-authorization-server"),
    ...wellKnown(issuer, "openid-configuration"),
    `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
  ]) {
    as = await getJson(u);
    if (as?.authorization_endpoint && as?.token_endpoint) break;
    as = null;
  }
  if (!as) {
    // Endpoints documentados pelo NoBreakAds, caso os metadados não respondam.
    const b = mcp.replace(/\/$/, "");
    as = {
      authorization_endpoint: `${b}/oauth/authorize`,
      token_endpoint: `${b}/oauth/token`,
      registration_endpoint: `${b}/oauth/register`,
    };
  }

  const scopes =
    (prm?.scopes_supported as string[] | undefined) ??
    (as.scopes_supported as string[] | undefined);

  return {
    issuer: as.issuer as string | undefined,
    authorization_endpoint: as.authorization_endpoint as string,
    token_endpoint: as.token_endpoint as string,
    registration_endpoint: as.registration_endpoint as string | undefined,
    resource: (prm?.resource as string | undefined) ?? mcp,
    scopes: scopes?.length ? scopes : undefined,
    token_auth_methods: as.token_endpoint_auth_methods_supported as
      | string[]
      | undefined,
  };
}

async function linha() {
  return prisma.integracao.findUnique({ where: { id: ID } });
}

// Garante um client_id para este redirect_uri: variável de ambiente, o já
// registrado no banco ou registro dinâmico (RFC 7591).
async function garantirCliente(
  meta: Metadados,
  redirectUri: string
): Promise<{ clientId: string; clientSecret: string | null }> {
  const envId = process.env.NOBREAKADS_CLIENT_ID?.trim();
  if (envId)
    return {
      clientId: envId,
      clientSecret: process.env.NOBREAKADS_CLIENT_SECRET?.trim() || null,
    };

  const atual = await linha();
  if (atual?.clientId && atual.redirectUri === redirectUri)
    return {
      clientId: atual.clientId,
      clientSecret: atual.clientSecret ? decifrar(atual.clientSecret) : null,
    };

  if (!meta.registration_endpoint)
    throw new Error(
      "O NoBreakAds não oferece registro automático: peça ao suporte um client_id e configure NOBREAKADS_CLIENT_ID na Vercel."
    );

  const res = await fetch(meta.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "CRM Focus",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok || !j.client_id)
    throw new Error(
      `Registro no NoBreakAds recusado (${res.status}): ${
        j.error_description ?? j.message ?? j.error ?? "sem detalhes"
      }. A URL de retorno ${redirectUri} precisa estar liberada pelo NoBreakAds.`
    );
  return { clientId: j.client_id, clientSecret: j.client_secret ?? null };
}

function b64url(buf: Buffer) {
  return buf.toString("base64url");
}

// Passo 1 do botão "Conectar": devolve a URL de login e o par state/verifier
// (guardado em cookie pela rota) para validar a volta.
export async function iniciarConexao(redirectUri: string) {
  const meta = await descobrir();
  const anterior = (await linha().catch(() => null))?.metadados as Record<string, unknown> | null;
  const faltando = (anterior?.escopos_faltando as string[] | undefined) ?? [];
  const { clientId, clientSecret } = await garantirCliente(meta, redirectUri);

  const dados = {
    metadados: { ...meta, escopos_faltando: faltando } as unknown as Prisma.InputJsonValue,
    clientId,
    clientSecret: clientSecret ? cifrar(clientSecret) : null,
    redirectUri,
  };
  await prisma.integracao.upsert({
    where: { id: ID },
    create: { id: ID, ...dados },
    update: dados,
  });

  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());

  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", meta.resource);
  url.searchParams.set("scope", escopoPedido(meta, faltando));

  return { url: url.toString(), state, verifier };
}

type RespostaToken = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function chamarToken(
  meta: Metadados,
  clientId: string,
  clientSecret: string | null,
  params: Record<string, string>
): Promise<RespostaToken> {
  const corpo = new URLSearchParams({ ...params, resource: meta.resource });
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  const metodos = meta.token_auth_methods ?? [];
  if (
    clientSecret &&
    metodos.includes("client_secret_basic") &&
    !metodos.includes("client_secret_post")
  ) {
    headers.Authorization =
      "Basic " +
      Buffer.from(
        `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`
      ).toString("base64");
  } else {
    corpo.set("client_id", clientId);
    if (clientSecret) corpo.set("client_secret", clientSecret);
  }

  const res = await fetch(meta.token_endpoint, {
    method: "POST",
    headers,
    body: corpo,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json().catch(() => ({}))) as RespostaToken;
  if (!res.ok || !j.access_token)
    throw new Error(
      `NoBreakAds recusou o acesso (${res.status}): ${
        j.error_description ?? j.error ?? "sem detalhes"
      }`
    );
  return j;
}

async function salvarTokens(
  t: RespostaToken,
  extra: Prisma.IntegracaoUpdateInput = {},
  db: Prisma.TransactionClient = prisma
) {
  const atual = await db.integracao.findUnique({
    where: { id: ID },
    select: { metadados: true },
  });
  const anterior = (atual?.metadados as Record<string, unknown> | null) ?? {};
  const concedidos = t.scope?.split(/\s+/) ?? [];
  const metadados = {
    ...anterior,
    ...(t.scope ? { escopo_concedido: t.scope } : {}),
    // O que foi concedido deixa de "faltar".
    escopos_faltando: ((anterior.escopos_faltando as string[] | undefined) ?? []).filter(
      (e) => !concedidos.includes(e)
    ),
  } as Prisma.InputJsonValue;
  await db.integracao.update({
    where: { id: ID },
    data: {
      metadados,
      accessToken: cifrar(t.access_token!),
      // Alguns servidores giram o refresh token; outros mantêm o anterior.
      ...(t.refresh_token ? { refreshToken: cifrar(t.refresh_token) } : {}),
      expiraEm: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null,
      ...extra,
    },
  });
}

// Passo 2: troca o code pelos tokens (volta do login).
export async function concluirConexao(code: string, verifier: string, userId: string) {
  const l = await linha();
  if (!l?.metadados || !l.clientId || !l.redirectUri)
    throw new Error("Conexão não iniciada. Clique em Conectar de novo.");
  const meta = l.metadados as unknown as Metadados;
  const t = await chamarToken(
    meta,
    l.clientId,
    l.clientSecret ? decifrar(l.clientSecret) : null,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: l.redirectUri,
      code_verifier: verifier,
    }
  );
  await salvarTokens(t, { conectadoEm: new Date(), conectadoPorId: userId });
}

// Token para chamar o MCP. Ordem: NOBREAKADS_TOKEN (se existir) → token salvo
// válido → renovação pelo refresh token. null = não conectado.
export async function obterAccessToken(forcarRenovacao = false): Promise<string | null> {
  const fixo = process.env.NOBREAKADS_TOKEN?.trim();
  if (fixo) return fixo;

  const l = await linha();
  if (!l?.accessToken) return null;

  const valido = !l.expiraEm || l.expiraEm.getTime() - Date.now() > 60_000;
  if (valido && !forcarRenovacao) return decifrar(l.accessToken);
  if (!l.refreshToken || !l.metadados || !l.clientId)
    return forcarRenovacao ? null : decifrar(l.accessToken);

  return renovar(forcarRenovacao ? l.accessToken : null);
}

// Renova com o refresh token, serializado entre instâncias da Vercel por um
// lock do Postgres: quem chega depois reaproveita o par já renovado em vez de
// gastar o refresh token (que gira a cada uso). Troca os dois tokens juntos.
async function renovar(tokenRecusado: string | null): Promise<string> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('integracao:nobreakads'))`;
      const l = await tx.integracao.findUnique({ where: { id: ID } });
      if (!l?.accessToken || !l.refreshToken || !l.metadados || !l.clientId)
        throw new Error("NoBreakAds não conectado (Integrações → Conectar)");

      // Outra instância renovou enquanto esperávamos o lock.
      const jaRenovado =
        tokenRecusado !== null
          ? l.accessToken !== tokenRecusado
          : !!l.expiraEm && l.expiraEm.getTime() - Date.now() > 60_000;
      if (jaRenovado) return decifrar(l.accessToken);

      const t = await chamarToken(
        l.metadados as unknown as Metadados,
        l.clientId,
        l.clientSecret ? decifrar(l.clientSecret) : null,
        { grant_type: "refresh_token", refresh_token: decifrar(l.refreshToken) }
      );
      await salvarTokens(t, {}, tx);
      return t.access_token!;
    },
    { timeout: 30_000, maxWait: 30_000 }
  );
}

// Teste de aceite: força uma renovação agora (sem novo login).
export async function renovarAgora(): Promise<void> {
  const l = await linha();
  if (!l?.accessToken) throw new Error("NoBreakAds não conectado");
  await renovar(l.accessToken);
}

export async function nobreakadsConectado(): Promise<boolean> {
  if (process.env.NOBREAKADS_TOKEN?.trim()) return true;
  try {
    const l = await linha();
    return Boolean(l?.accessToken);
  } catch {
    return false; // tabela ainda não migrada
  }
}

export async function statusConexao() {
  if (process.env.NOBREAKADS_TOKEN?.trim())
    return {
      conectado: true,
      via: "token" as const,
      conectadoEm: null,
      expiraEm: null,
      escopo: null,
      disponiveis: null,
      faltando: null,
    };
  const l = await linha().catch(() => null);
  const meta = (l?.metadados as Record<string, unknown> | null) ?? {};
  return {
    conectado: Boolean(l?.accessToken),
    via: "oauth" as const,
    conectadoEm: l?.conectadoEm ?? null,
    expiraEm: l?.expiraEm ?? null,
    escopo: (meta.escopo_concedido as string | undefined) ?? null,
    disponiveis: (meta.scopes as string[] | undefined) ?? null,
    faltando: (meta.escopos_faltando as string[] | undefined) ?? null,
  };
}

// O CRM tem permissão para alterar campanhas (botão Aplicar do Gestor IA)?
// null = não dá para saber (o NoBreakAds não informou os escopos).
export async function podeAlterarCampanhas(): Promise<boolean | null> {
  const st = await statusConexao();
  if (!st.conectado) return false;
  if (st.faltando?.length) return false;
  if (!st.escopo) return null;
  const concedidos = st.escopo.split(/\s+/);
  if (concedidos.includes("mcp:write") || escoposDeCampanha(concedidos).length) return true;
  return st.disponiveis ? false : null;
}

export async function desconectar() {
  await prisma.integracao.updateMany({
    where: { id: ID },
    data: {
      accessToken: null,
      refreshToken: null,
      expiraEm: null,
      conectadoEm: null,
      conectadoPorId: null,
    },
  });
}
