import { NextResponse, type NextRequest } from "next/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { chaveValida } from "@/lib/gestor-ia";
import {
  ErroCriativo,
  assumirTrabalho,
  contextoCriativo,
  entregaSchema,
  entregarCriativo,
  falharCriativo,
  orcamentoCriativos,
  publicacaoSchema,
  registrarPublicacao,
} from "@/lib/criativos";
import { avisarCriativosProntos } from "@/lib/orquestrador/criativos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const negado = () => NextResponse.json({ erro: "Chave inválida" }, { status: 401 });

// Para a tarefa agendada do agente Criativos (chave do Gestor IA).
// GET: fila aberta e orçamento; ?id=x traz o contexto completo de um pedido.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const id = req.nextUrl.searchParams.get("id");
  try {
    if (id) return NextResponse.json(await contextoCriativo(id));
    const [abertos, orcamento] = await Promise.all([
      prisma.pedidoCriativo.findMany({
        where: { status: { in: ["PEDIDO", "GERANDO", "AJUSTE", "PARA_APROVAR", "APROVADO"] } },
        orderBy: { criadoEm: "asc" },
        select: { id: true, formato: true, status: true, origem: true, criadoEm: true, client: { select: { nomeRazaoSocial: true } } },
      }),
      orcamentoCriativos(),
    ]);
    return NextResponse.json({ abertos, orcamento });
  } catch (e) {
    if (e instanceof ErroCriativo) return NextResponse.json({ erro: e.message }, { status: 404 });
    throw e;
  }
}

const acaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("assumir"), limite: z.number().int().min(1).max(4).optional() }),
  z.object({ acao: z.literal("entregar"), id: z.string() }).merge(entregaSchema),
  z.object({ acao: z.literal("erro"), id: z.string(), erro: z.string().min(1).max(2000) }),
  z.object({ acao: z.literal("publicado"), id: z.string() }).merge(publicacaoSchema),
  z.object({ acao: z.literal("erro_publicacao"), id: z.string(), erro: z.string().min(1).max(2000) }),
]);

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
    if (a.acao === "assumir") return NextResponse.json(await assumirTrabalho(a.limite ?? 2));
    if (a.acao === "entregar") {
      const { acao: _a, id, ...d } = a;
      const r = await entregarCriativo(id, d);
      // Orquestrador manda as peças no WhatsApp do dono para validar.
      waitUntil(avisarCriativosProntos(id).catch((e) => console.error("[criativos] aviso WhatsApp", e)));
      return NextResponse.json(r);
    }
    if (a.acao === "publicado") {
      const { acao: _a, id, ...d } = a;
      return NextResponse.json(await registrarPublicacao(id, d));
    }
    return NextResponse.json(await falharCriativo(a.id, a.erro, a.acao === "erro_publicacao"));
  } catch (e) {
    if (e instanceof ErroCriativo) return NextResponse.json({ erro: e.message }, { status: 400 });
    throw e;
  }
}
