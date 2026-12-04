import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import {
  acoesSchema,
  acrescentarAcoes,
  chaveValida,
  listarPendentesParaAcao,
} from "@/lib/gestor-ia";

export const dynamic = "force-dynamic";

// Sugestões pendentes (para preparar a ação das que vieram sem ação).
// Mesma chave do envio das análises.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  return NextResponse.json({ sugestoes: await listarPendentesParaAcao() });
}

// Acrescenta a ação (pausar/ativar, orçamento, negativar) a sugestões
// pendentes sem ação. Nada é executado: vira o botão Aplicar no CRM.
export async function PATCH(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ erro: "JSON inválido" }, { status: 400 });
  }
  const parsed = acoesSchema.safeParse(corpo);
  if (!parsed.success)
    return NextResponse.json(
      {
        erro: "Formato inválido",
        detalhes: parsed.error.errors.slice(0, 10).map((e) => ({
          campo: e.path.join("."),
          mensagem: e.message,
        })),
      },
      { status: 400 }
    );
  const resultado = await acrescentarAcoes(parsed.data.itens);
  revalidatePath("/gestor-ia");
  revalidatePath("/clientes/[id]", "page");
  return NextResponse.json({ resultado });
}
