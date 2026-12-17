import { NextResponse, type NextRequest } from "next/server";
import { chaveValida } from "@/lib/gestor-ia";
import { carregarPerfil } from "@/lib/documentos";

export const dynamic = "force-dynamic";

// Logo da agência (para o motor de documentos).
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const p = await carregarPerfil();
  if (!p?.logo) return NextResponse.json({ erro: "Sem logo" }, { status: 404 });
  return new NextResponse(new Uint8Array(p.logo), {
    headers: { "content-type": p.logoTipo ?? "image/png", "cache-control": "no-store" },
  });
}
