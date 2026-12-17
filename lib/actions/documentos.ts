"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import {
  ErroDocumento,
  TIPOS_DOCUMENTO,
  cancelarDocumento,
  criarBriefing,
  definirPastaCliente,
  pedirDocumento,
  perfilSchema,
  refazerDocumento,
  removerDocumento,
  responderBriefing,
  salvarPerfil,
  type Respostas,
} from "@/lib/documentos";
import { prisma } from "@/lib/prisma";

const LOGO_MAX = 1024 * 1024;

async function exigirLogin() {
  const s = await auth();
  if (!s?.user) redirect("/login");
  return s.user as { id?: string };
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const voltarCliente = (clientId: string, q: string): never =>
  redirect(`/clientes/${clientId}?${q}#documentos`);

export async function salvarPerfilAction(formData: FormData) {
  await exigirLogin();
  const txt = (k: string) => String(formData.get(k) ?? "");
  const p = perfilSchema.safeParse({
    nome: txt("nome"),
    corPrimaria: txt("corPrimaria"),
    corSecundaria: txt("corSecundaria"),
    fonte: txt("fonte") || "Inter",
    site: txt("site"),
    email: txt("email"),
    whatsapp: txt("whatsapp"),
    instagram: txt("instagram"),
    responsavelNome: txt("responsavelNome"),
    responsavelCargo: txt("responsavelCargo"),
    cnpj: txt("cnpj"),
    cidadeUf: txt("cidadeUf"),
    pastaClientesDriveId: txt("pastaClientesDriveId"),
  });
  if (!p.success) redirect(`/perfil-agencia?erro=${encodeURIComponent(p.error.errors[0].message)}`);

  let logo: { bytes: Buffer; tipo: string } | "remover" | undefined;
  const arq = formData.get("logo");
  if (formData.get("removerLogo") === "1") logo = "remover";
  else if (arq instanceof File && arq.size > 0) {
    if (!["image/png", "image/jpeg"].includes(arq.type))
      redirect(`/perfil-agencia?erro=${encodeURIComponent("O logo precisa ser PNG ou JPG.")}`);
    if (arq.size > LOGO_MAX)
      redirect(`/perfil-agencia?erro=${encodeURIComponent("O logo pode ter no máximo 1 MB.")}`);
    logo = { bytes: Buffer.from(await arq.arrayBuffer()), tipo: arq.type };
  }
  try {
    await salvarPerfil(p.data, logo);
  } catch (e) {
    redirect(`/perfil-agencia?erro=${encodeURIComponent(msg(e))}`);
  }
  revalidatePath("/perfil-agencia");
  redirect("/perfil-agencia?ok=1");
}

export async function pedirDocumentoAction(clientId: string, formData: FormData) {
  const u = await exigirLogin();
  const tipo = String(formData.get("tipo") ?? "");
  if (!(TIPOS_DOCUMENTO as readonly string[]).includes(tipo)) voltarCliente(clientId, "docErro=Tipo%20inv%C3%A1lido");
  try {
    await pedirDocumento({
      clientId,
      tipo: tipo as (typeof TIPOS_DOCUMENTO)[number],
      observacoes: String(formData.get("observacoes") ?? "").slice(0, 2000),
      userId: u.id ?? null,
    });
  } catch (e) {
    voltarCliente(clientId, `docErro=${encodeURIComponent(msg(e))}`);
  }
  revalidatePath(`/clientes/${clientId}`);
  revalidatePath("/gestor-ia/documentos");
  voltarCliente(clientId, "docOk=pedido");
}

export async function cancelarDocumentoAction(id: string, voltar: string) {
  await exigirLogin();
  let erro = "";
  try {
    await cancelarDocumento(id);
  } catch (e) {
    erro = msg(e);
  }
  revalidatePath(voltar.split("?")[0].split("#")[0]);
  redirect(erro ? `${voltar}${voltar.includes("?") ? "&" : "?"}docErro=${encodeURIComponent(erro)}` : voltar);
}

export async function removerDocumentoAction(id: string, voltar: string) {
  await exigirLogin();
  let erro = "";
  try {
    await removerDocumento(id);
  } catch (e) {
    erro = msg(e);
  }
  revalidatePath(voltar.split("?")[0].split("#")[0]);
  revalidatePath("/gestor-ia/documentos");
  redirect(erro ? `${voltar}${voltar.includes("?") ? "&" : "?"}docErro=${encodeURIComponent(erro)}` : voltar);
}

export async function refazerDocumentoAction(id: string, voltar: string) {
  await exigirLogin();
  let erro = "";
  try {
    await refazerDocumento(id);
  } catch (e) {
    erro = msg(e);
  }
  revalidatePath(voltar.split("?")[0].split("#")[0]);
  redirect(erro ? `${voltar}${voltar.includes("?") ? "&" : "?"}docErro=${encodeURIComponent(erro)}` : voltar);
}

export async function criarBriefingAction(clientId: string) {
  await exigirLogin();
  try {
    await criarBriefing(clientId);
  } catch (e) {
    voltarCliente(clientId, `docErro=${encodeURIComponent(msg(e))}`);
  }
  revalidatePath(`/clientes/${clientId}`);
  voltarCliente(clientId, "docOk=briefing");
}

export async function salvarPastaClienteAction(clientId: string, formData: FormData) {
  await exigirLogin();
  try {
    await definirPastaCliente(clientId, String(formData.get("pasta") ?? ""));
  } catch (e) {
    voltarCliente(clientId, `docErro=${encodeURIComponent(msg(e))}`);
  }
  revalidatePath(`/clientes/${clientId}`);
  voltarCliente(clientId, "docOk=pasta");
}

// Link público do briefing: sem login, protegido pelo token.
export async function responderBriefingAction(
  token: string,
  respostas: Respostas
): Promise<{ ok: true } | { ok: false; erro: string }> {
  try {
    await responderBriefing(token, respostas);
    return { ok: true };
  } catch (e) {
    if (e instanceof ErroDocumento) return { ok: false, erro: e.message };
    console.error("briefing", e);
    return { ok: false, erro: "Não foi possível enviar agora. Tente de novo em instantes." };
  }
}

export async function excluirBriefingAction(id: string, clientId: string) {
  await exigirLogin();
  await prisma.briefing.deleteMany({ where: { id, clientId, status: "ENVIADO" } });
  revalidatePath(`/clientes/${clientId}`);
  voltarCliente(clientId, "docOk=briefingExcluido");
}
