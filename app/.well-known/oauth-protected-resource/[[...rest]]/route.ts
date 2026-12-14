import type { NextRequest } from "next/server";
import { metadadosRecurso, origemDe } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// Metadados do recurso protegido (RFC 9728): diz ao Claude onde fazer login.
export function GET(req: NextRequest) {
  return json(metadadosRecurso(origemDe(req.headers, req.url)));
}
export const OPTIONS = preflight;
