import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { concluirConexao } from "@/lib/nobreakads-oauth";
import { COOKIE_OAUTH } from "@/lib/nobreakads-redirect";
import { decifrar } from "@/lib/cripto";

export const dynamic = "force-dynamic";

// Volta do login do NoBreakAds (redirect_uri): valida o state, troca o code
// pelos tokens e volta para a tela de Integrações.
export async function GET(req: NextRequest) {
  const voltar = (q: string) => {
    const res = NextResponse.redirect(new URL(`/integracoes?${q}`, req.url));
    res.cookies.delete({ name: COOKIE_OAUTH, path: "/api/nobreakads" });
    return res;
  };

  const p = req.nextUrl.searchParams;
  // Sem code nem error: não é uma volta de login (ex.: teste de publicação).
  if (!p.get("code") && !p.get("error"))
    return new NextResponse("Autorização ausente", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });

  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));

  const erro = p.get("error");
  if (erro)
    return voltar(
      `erro=${encodeURIComponent(p.get("error_description") ?? erro)}`
    );

  let salvo: { state?: string; verifier?: string; userId?: string; exp?: number } = {};
  try {
    const c = req.cookies.get(COOKIE_OAUTH)?.value;
    if (c) salvo = JSON.parse(decifrar(c));
  } catch {
    salvo = {};
  }
  const code = p.get("code");
  if (
    !code ||
    !salvo.state ||
    !salvo.verifier ||
    p.get("state") !== salvo.state ||
    salvo.userId !== session.user.id ||
    !salvo.exp ||
    salvo.exp < Date.now()
  )
    return voltar(
      `erro=${encodeURIComponent("Login expirado ou inválido. Tente conectar de novo.")}`
    );

  try {
    await concluirConexao(code, salvo.verifier, session.user.id);
    return voltar("ok=1");
  } catch (e) {
    return voltar(
      `erro=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`
    );
  }
}
