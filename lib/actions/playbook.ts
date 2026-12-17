"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  ErroPlaybook,
  lerItem,
  resolverProposta,
  revisarEmDe,
  salvarVersao,
} from "@/lib/playbook";

async function usuario() {
  const s = await auth();
  if (!s?.user?.id) throw new Error("Não autenticado");
  return { id: s.user.id, nome: s.user.name ?? "Usuário" };
}

const linhas = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

const caminhoDe = (slug: string, extra = "") => `/gestor-ia/playbook/${slug}${extra}`;

// Edição manual: o texto principal (caminho vazio) ou um arquivo de apoio.
export async function salvarEdicaoAction(formData: FormData) {
  const u = await usuario();
  const slug = String(formData.get("slug") ?? "");
  const caminho = String(formData.get("caminho") ?? "");
  const texto = String(formData.get("texto") ?? "").replace(/\r\n/g, "\n");
  const motivo = String(formData.get("motivo") ?? "").trim();
  let erro = "";
  try {
    if (!motivo) throw new ErroPlaybook("Explique o motivo da mudança.");
    const { item, versao } = await lerItem(slug);
    const arquivos = { ...versao.arquivos };
    if (caminho) arquivos[caminho] = texto;
    const r = await salvarVersao(item.id, {
      conteudo: caminho ? versao.conteudo : texto,
      arquivos,
      motivo,
      fontes: linhas(formData.get("fontes")),
      autor: u.nome,
      autorUserId: u.id,
    });
    revalidatePath("/gestor-ia/playbook");
    if (r.semMudanca) erro = "Nada mudou em relação à versão atual.";
  } catch (e) {
    if (!(e instanceof ErroPlaybook)) throw e;
    erro = e.message;
  }
  const q = caminho ? `?arquivo=${encodeURIComponent(caminho)}` : "";
  redirect(caminhoDe(slug, erro ? `${q}${q ? "&" : "?"}erro=${encodeURIComponent(erro)}` : `${q}${q ? "&" : "?"}ok=1`));
}

export async function restaurarVersaoAction(formData: FormData) {
  const u = await usuario();
  const slug = String(formData.get("slug") ?? "");
  const numero = Number(formData.get("numero"));
  const { item, versao } = await lerItem(slug, numero);
  await salvarVersao(item.id, {
    conteudo: versao.conteudo,
    arquivos: versao.arquivos,
    motivo: `Restaurada a versão ${numero}`,
    autor: u.nome,
    autorUserId: u.id,
  });
  revalidatePath("/gestor-ia/playbook");
  redirect(caminhoDe(slug, "?ok=1"));
}

export async function marcarRevisadoAction(formData: FormData) {
  await usuario();
  const slug = String(formData.get("slug") ?? "");
  const agora = new Date();
  await prisma.playbookItem.update({ where: { slug }, data: { verificadoEm: agora, revisarEm: revisarEmDe(agora) } });
  revalidatePath("/gestor-ia/playbook");
  redirect(caminhoDe(slug, "?ok=1"));
}

export async function alternarAtivoAction(formData: FormData) {
  await usuario();
  const slug = String(formData.get("slug") ?? "");
  const item = await prisma.playbookItem.findUniqueOrThrow({ where: { slug } });
  await prisma.playbookItem.update({ where: { slug }, data: { ativo: !item.ativo } });
  revalidatePath("/gestor-ia/playbook");
  redirect(caminhoDe(slug));
}

export async function resolverPropostaAction(formData: FormData) {
  const u = await usuario();
  const id = String(formData.get("id") ?? "");
  const aprovar = formData.get("decisao") === "aprovar";
  let msg: string;
  try {
    msg = await resolverProposta(id, aprovar, u, String(formData.get("comentario") ?? ""));
  } catch (e) {
    if (!(e instanceof ErroPlaybook)) throw e;
    msg = e.message;
  }
  revalidatePath("/gestor-ia/playbook");
  redirect(`/gestor-ia/playbook/propostas?msg=${encodeURIComponent(msg)}`);
}

// Aprova de uma vez todas as revalidações pendentes (não mudam texto).
export async function aprovarRevalidacoesAction() {
  const u = await usuario();
  const { aprovarRevalidacoes } = await import("@/lib/revisao-playbook");
  const n = await aprovarRevalidacoes(u);
  revalidatePath("/gestor-ia/playbook");
  redirect(`/gestor-ia/playbook/propostas?msg=${encodeURIComponent(`${n} item(ns) confirmado(s) como válidos; próxima revisão em 90 dias.`)}`);
}
