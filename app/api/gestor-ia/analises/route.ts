import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { analiseSchema, chaveValida, registrarAnalise } from "@/lib/gestor-ia";

export const dynamic = "force-dynamic";

// Recebe a análise do Gestor de tráfego IA (tarefa agendada).
// Autenticação: Authorization: Bearer <chave gerada na tela Gestor IA>.
export async function POST(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });

  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ erro: "JSON inválido" }, { status: 400 });
  }

  const parsed = analiseSchema.safeParse(corpo);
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

  const r = await registrarAnalise(parsed.data);
  revalidatePath("/gestor-ia");
  revalidatePath("/painel");
  revalidatePath("/clientes/[id]", "page");
  return NextResponse.json(r, { status: r.duplicada ? 200 : 201 });
}
