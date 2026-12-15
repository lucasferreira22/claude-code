import { NextResponse, type NextRequest } from "next/server";
import { chaveValida, listarAprendizados } from "@/lib/gestor-ia";
import { resultadosParaAprender } from "@/lib/intervencoes";

export const dynamic = "force-dynamic";

// Notas do dono nas sugestões anteriores, para o Gestor de tráfego IA
// aprender antes de cada análise. Mesma chave do envio das análises.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const [aprendizados, resultados] = await Promise.all([listarAprendizados(), resultadosParaAprender()]);
  return NextResponse.json({ ...aprendizados, resultados });
}
