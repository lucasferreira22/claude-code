import { ErroOAuth, renovarToken, trocarCodigo } from "@/lib/mcp/oauth";
import { json, lerCorpo, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = await lerCorpo(req);
  try {
    if (p.grant_type === "authorization_code") return json(await trocarCodigo(p));
    if (p.grant_type === "refresh_token") return json(await renovarToken(p));
    throw new ErroOAuth("unsupported_grant_type", "Use authorization_code ou refresh_token.");
  } catch (e) {
    if (e instanceof ErroOAuth) return json({ error: e.codigo, error_description: e.message }, e.status);
    throw e;
  }
}
export const OPTIONS = preflight;
