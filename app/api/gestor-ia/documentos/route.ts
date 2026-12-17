import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { chaveValida } from "@/lib/gestor-ia";
import {
  ErroDocumento,
  assumirPedidos,
  conclusaoSchema,
  concluirDocumento,
  contextoDocumento,
  definirPastaCliente,
  falharDocumento,
} from "@/lib/documentos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const negado = () => NextResponse.json({ erro: "Chave inválida" }, { status: 401 });

// Para a tarefa agendada que gera os documentos (mesma chave do Gestor IA).
// GET: pedidos abertos (resumo); ?id=x traz o contexto completo de um pedido.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const id = req.nextUrl.searchParams.get("id");
  try {
    if (id) return NextResponse.json(await contextoDocumento(id));
    const abertos = await prisma.documento.findMany({
      where: { status: { in: ["PEDIDO", "GERANDO"] } },
      orderBy: { criadoEm: "asc" },
      select: {
        id: true,
        tipo: true,
        status: true,
        tentativas: true,
        travadoAte: true,
        criadoEm: true,
        client: { select: { nomeRazaoSocial: true } },
      },
    });
    return NextResponse.json({ abertos });
  } catch (e) {
    if (e instanceof ErroDocumento) return NextResponse.json({ erro: e.message }, { status: 404 });
    throw e;
  }
}

const acaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("assumir"), limite: z.number().int().min(1).max(5).optional() }),
  z.object({ acao: z.literal("concluir"), id: z.string() }).merge(conclusaoSchema),
  z.object({ acao: z.literal("erro"), id: z.string(), erro: z.string().min(1).max(2000) }),
  z.object({ acao: z.literal("pasta"), clientId: z.string(), pastaDriveId: z.string().max(300) }),
]);

// POST { acao: "assumir" | "concluir" | "erro" | "pasta", ... }
export async function POST(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const p = acaoSchema.safeParse(await req.json().catch(() => null));
  if (!p.success)
    return NextResponse.json(
      { erro: p.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") },
      { status: 400 }
    );
  const a = p.data;
  try {
    if (a.acao === "assumir") return NextResponse.json({ pedidos: await assumirPedidos(a.limite ?? 3) });
    if (a.acao === "concluir") {
      const { acao: _a, id, ...dados } = a;
      return NextResponse.json(await concluirDocumento(id, dados));
    }
    if (a.acao === "erro") return NextResponse.json(await falharDocumento(a.id, a.erro));
    return NextResponse.json({ ok: true, pastaDriveId: await definirPastaCliente(a.clientId, a.pastaDriveId) });
  } catch (e) {
    if (e instanceof ErroDocumento) return NextResponse.json({ erro: e.message }, { status: 400 });
    throw e;
  }
}
