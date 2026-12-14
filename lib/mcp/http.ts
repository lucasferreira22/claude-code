import { NextResponse } from "next/server";

// Clientes OAuth/MCP podem chamar de outros domínios.
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

export function json(dados: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(dados, {
    status,
    headers: { ...CORS, "Cache-Control": "no-store", ...extra },
  });
}

export const preflight = () => new NextResponse(null, { status: 204, headers: CORS });

// Corpo de POST em form-urlencoded (padrão OAuth) ou JSON.
export async function lerCorpo(req: Request): Promise<Record<string, string | undefined>> {
  const tipo = req.headers.get("content-type") ?? "";
  try {
    if (tipo.includes("application/json")) {
      const j = (await req.json()) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(j ?? {}).map(([k, v]) => [k, v == null ? undefined : String(v)]));
    }
    const f = new URLSearchParams(await req.text());
    return Object.fromEntries(f.entries());
  } catch {
    return {};
  }
}
