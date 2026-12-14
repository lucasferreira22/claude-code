import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { chaveValida } from "@/lib/gestor-ia";
import { ErroPlaybook, importarItem, listarItens, lerItem, TIPOS_ITEM } from "@/lib/playbook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Playbook para a tarefa agendada do Gestor IA (mesma chave das análises).
// GET: lista; ?slug=x traz o texto; ?slug=x&arquivo=caminho traz um arquivo.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const slug = sp.get("slug");
  try {
    if (!slug)
      return NextResponse.json(
        await listarItens({ tipo: sp.get("tipo") ?? undefined, categoria: sp.get("categoria") ?? undefined, busca: sp.get("busca") ?? undefined })
      );
    const { item, versao } = await lerItem(slug);
    const arquivo = sp.get("arquivo");
    if (arquivo) {
      if (!(arquivo in versao.arquivos)) return NextResponse.json({ erro: "Arquivo não encontrado" }, { status: 404 });
      return NextResponse.json({ slug, versao: versao.numero, arquivo, conteudo: versao.arquivos[arquivo] });
    }
    return NextResponse.json({
      slug,
      titulo: item.titulo,
      versao: versao.numero,
      verificadoEm: item.verificadoEm,
      revisarEm: item.revisarEm,
      vencido: item.vencido,
      conteudo: versao.conteudo,
      arquivos: Object.keys(versao.arquivos).sort(),
    });
  } catch (e) {
    if (e instanceof ErroPlaybook) return NextResponse.json({ erro: e.message }, { status: 404 });
    throw e;
  }
}

const itemSchema = z.object({
  slug: z.string(),
  tipo: z.enum(TIPOS_ITEM),
  categoria: z.string().min(1).max(60),
  titulo: z.string().min(1).max(200),
  descricao: z.string().max(4000),
  origem: z.string().min(1).max(100),
  conteudo: z.string(),
  arquivos: z.record(z.string()).optional(),
});

// POST { itens: [...] } — importa itens do pacote. Item novo entra direto;
// item existente que mudou vira proposta (não sobrescreve ajustes).
export async function POST(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Chave inválida" }, { status: 401 });
  const corpo = z.object({ itens: z.array(itemSchema).min(1).max(50) }).safeParse(await req.json().catch(() => null));
  if (!corpo.success)
    return NextResponse.json({ erro: corpo.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") }, { status: 400 });
  const resultado: Record<string, string> = {};
  for (const it of corpo.data.itens) {
    try {
      resultado[it.slug] = await importarItem(it);
    } catch (e) {
      if (!(e instanceof ErroPlaybook)) throw e;
      resultado[it.slug] = `erro: ${e.message}`;
    }
  }
  return NextResponse.json({ ok: true, resultado });
}
