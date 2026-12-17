import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { chaveValida } from "@/lib/gestor-ia";
import { ErroDocumento, atualizarPerfil, carregarPerfil, perfilKit, perfilSchema } from "@/lib/documentos";

export const dynamic = "force-dynamic";

const negado = () => NextResponse.json({ erro: "Chave inválida" }, { status: 401 });

// perfil-agencia.json no formato do motor de documentos.
export async function GET(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const p = await carregarPerfil();
  if (!p) return NextResponse.json({ erro: "Perfil da agência não cadastrado" }, { status: 404 });
  return NextResponse.json(perfilKit(p));
}

const LOGO_MAX = 1024 * 1024;
const putSchema = perfilSchema.partial().extend({
  logoBase64: z.string().max(Math.ceil((LOGO_MAX * 4) / 3) + 8).optional(),
  logoTipo: z.enum(["image/png", "image/jpeg"]).optional(),
});

// PUT: grava o perfil (mesmas regras da tela). Campos ausentes mantêm o valor
// atual; "" apaga. Sem logoBase64, mantém o logo atual.
export async function PUT(req: NextRequest) {
  if (!(await chaveValida(req.headers.get("authorization")))) return negado();
  const p = putSchema.safeParse(await req.json().catch(() => null));
  if (!p.success)
    return NextResponse.json(
      { erro: p.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") },
      { status: 400 }
    );
  const { logoBase64, logoTipo, ...novos } = p.data;

  let logo: { bytes: Buffer; tipo: string } | undefined;
  if (logoBase64) {
    const bytes = Buffer.from(logoBase64, "base64");
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if ((!png && !jpg) || bytes.length > LOGO_MAX)
      return NextResponse.json({ erro: "O logo precisa ser PNG ou JPG de até 1 MB." }, { status: 400 });
    logo = { bytes, tipo: logoTipo ?? (png ? "image/png" : "image/jpeg") };
  }
  try {
    const salvo = await atualizarPerfil(novos, logo);
    return NextResponse.json({ ok: true, perfil: perfilKit(salvo), temLogo: !!salvo.logo });
  } catch (e) {
    if (e instanceof ErroDocumento) return NextResponse.json({ erro: e.message }, { status: 400 });
    throw e;
  }
}
