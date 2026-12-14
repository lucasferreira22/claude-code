import { ErroOAuth, registrarApp } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// Registro dinâmico do app (RFC 7591). Registrar não dá acesso a nada: o
// acesso só existe depois do login no CRM e do "Permitir".
export async function POST(req: Request) {
  try {
    const corpo = await req.json().catch(() => null);
    return json(await registrarApp(corpo), 201);
  } catch (e) {
    if (e instanceof ErroOAuth) return json({ error: e.codigo, error_description: e.message }, e.status);
    throw e;
  }
}
export const OPTIONS = preflight;
