import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { iniciarConexao } from "@/lib/nobreakads-oauth";
import { COOKIE_OAUTH, redirectUriDe } from "@/lib/nobreakads-redirect";
import { cifrar } from "@/lib/cripto";

export const dynamic = "force-dynamic";

// Botão "Conectar à NoBreakAds": manda para o login deles (OAuth + PKCE).
export async function GET(req: NextRequest) {
  // A volta do login só é aceita no domínio liberado no NoBreakAds. Se o CRM
  // foi aberto por outro domínio, começa a conexão por lá (o cookie do state
  // precisa estar no mesmo domínio do callback).
  const redirectUri = redirectUriDe(req.nextUrl.origin);
  const destino = new URL(redirectUri);
  if (destino.host !== req.nextUrl.host)
    return NextResponse.redirect(`${destino.origin}/api/nobreakads/connect`);

  const session = await auth();
  if (!session?.user) return NextResponse.redirect(new URL("/login", req.url));

  try {
    const { url, state, verifier } = await iniciarConexao(redirectUri);
    const res = NextResponse.redirect(url);
    res.cookies.set(COOKIE_OAUTH, cifrar(
        JSON.stringify({
          state,
          verifier,
          userId: session.user.id,
          exp: Date.now() + 10 * 60_000,
        })
      ), {
      httpOnly: true,
      secure: req.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: "/api/nobreakads",
      maxAge: 600,
    });
    return res;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.redirect(
      new URL(`/integracoes?erro=${encodeURIComponent(msg)}`, req.url)
    );
  }
}
