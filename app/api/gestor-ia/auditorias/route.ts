import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { chaveValida } from "@/lib/gestor-ia";
import { normalizarNome } from "@/lib/nobreakads";
import { carregarCatalogo, ErroAuditoria, registrarAuditoria, registroSchema } from "@/lib/auditoria";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Auditorias pela tarefa agendada (mesma chave das análises).
// GET ?plataforma=META|GOOGLE → checklist atual do playbook.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const p = req.nextUrl.searchParams.get("plataforma");
  if (p !== "META" && p !== "GOOGLE") return NextResponse.json({ erro: "Informe plataforma=META ou GOOGLE" }, { status: 400 });
  try {
    return NextResponse.json(await carregarCatalogo(p));
  } catch (e) {
    if (e instanceof ErroAuditoria) return NextResponse.json({ erro: e.message }, { status: 404 });
    throw e;
  }
}

// POST { cliente | nobreakadsClientId, plataforma, periodo, resumo, respostas: [...] }
export async function POST(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const corpo = registroSchema
    .extend({ cliente: z.string().optional(), nobreakadsClientId: z.string().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!corpo.success)
    return NextResponse.json({ erro: corpo.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") }, { status: 400 });
  const d = corpo.data;
  const clientes = await prisma.client.findMany({ select: { id: true, nomeRazaoSocial: true, nobreakAdsClientId: true } });
  const c =
    (d.nobreakadsClientId && clientes.find((x) => x.nobreakAdsClientId === d.nobreakadsClientId)) ||
    (d.cliente && (clientes.find((x) => x.id === d.cliente) ?? clientes.find((x) => normalizarNome(x.nomeRazaoSocial) === normalizarNome(d.cliente!))));
  if (!c) return NextResponse.json({ erro: "Cliente não encontrado no CRM" }, { status: 404 });
  try {
    return NextResponse.json(await registrarAuditoria(c.id, d, "Tarefa agendada do Gestor IA"));
  } catch (e) {
    if (e instanceof ErroAuditoria) return NextResponse.json({ erro: e.message }, { status: 400 });
    throw e;
  }
}
