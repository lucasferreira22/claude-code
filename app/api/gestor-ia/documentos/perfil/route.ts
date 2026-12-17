import { NextResponse, type NextRequest } from "next/server";
import { chaveValida } from "@/lib/gestor-ia";
import { carregarPerfil, perfilKit } from "@/lib/documentos";

export const dynamic = "force-dynamic";

// perfil-agencia.json no formato do motor de documentos.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const p = await carregarPerfil();
  if (!p) return NextResponse.json({ erro: "Perfil da agência não cadastrado" }, { status: 404 });
  return NextResponse.json(perfilKit(p));
}
