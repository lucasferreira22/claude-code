import type { NextRequest } from "next/server";
import { metadadosServidor, origemDe } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// Metadados do servidor de autorização (RFC 8414). Responde também em
// /.well-known/oauth-authorization-server/api/mcp.
export function GET(req: NextRequest) {
  return json(metadadosServidor(origemDe(req.headers, req.url)));
}
export const OPTIONS = preflight;
