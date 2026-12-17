import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { chaveValida } from "@/lib/gestor-ia";
import { ErroPlaybook } from "@/lib/playbook";
import {
  conclusaoRevisaoSchema,
  concluirRevisao,
  contextoRevisao,
  mesSP,
  propostaRevisaoSchema,
  proporNaRevisao,
} from "@/lib/revisao-playbook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const negado = () => NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
const mesSchema = z.string().regex(/^\d{4}-\d{2}$/);

// Revisão mensal do playbook, para a tarefa agendada (chave do Gestor IA).
// GET: o que conferir no mês, propostas abertas e evidências internas.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const mes = mesSchema.safeParse(req.nextUrl.searchParams.get("mes"));
  return NextResponse.json(await contextoRevisao(mes.success ? mes.data : mesSP()));
}

const acaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("propor"), mes: mesSchema.optional() }).merge(propostaRevisaoSchema),
  z.object({ acao: z.literal("concluir"), mes: mesSchema.optional() }).merge(conclusaoRevisaoSchema),
]);

// POST { acao: "propor", tipo, slug, resumo, motivo, fontes, conteudo?, arquivos? }
//      { acao: "concluir", resumo, fontes, itens }
export async function POST(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const p = acaoSchema.safeParse(await req.json().catch(() => null));
  if (!p.success)
    return NextResponse.json(
      { erro: p.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") },
      { status: 400 }
    );
  const { acao, mes, ...dados } = p.data;
  const m = mes ?? mesSP();
  try {
    if (acao === "propor") return NextResponse.json({ ok: true, ...(await proporNaRevisao(m, dados as z.infer<typeof propostaRevisaoSchema>)) });
    const r = await concluirRevisao(m, dados as z.infer<typeof conclusaoRevisaoSchema>);
    return NextResponse.json({ ok: true, mes: r.mes, propostas: r.propostas });
  } catch (e) {
    if (e instanceof ErroPlaybook) return NextResponse.json({ erro: e.message }, { status: 400 });
    throw e;
  }
}
