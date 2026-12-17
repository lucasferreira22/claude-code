"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  ErroCriativo,
  cancelarCriativo,
  decidirCriativo,
  decisaoSchema,
  pedidoSchema,
  pedirCriativo,
  refazerCriativo,
} from "@/lib/criativos";

async function usuario() {
  const s = await auth();
  if (!s?.user) redirect("/login");
  return s.user as { id?: string; name?: string | null };
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const comParam = (voltar: string, q: string) => {
  const [base, hash] = voltar.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}${q}${hash ? `#${hash}` : ""}`;
};
const revalidar = (voltar: string) => {
  revalidatePath(voltar.split("?")[0].split("#")[0]);
  revalidatePath("/gestor-ia/criativos");
  revalidatePath("/gestor-ia/agentes");
};

export async function pedirCriativoAction(clientId: string, formData: FormData) {
  const u = await usuario();
  const voltar = `/clientes/${clientId}#criativos`;
  const p = pedidoSchema.safeParse({
    formato: String(formData.get("formato") ?? ""),
    quantidade: Number(formData.get("quantidade") ?? 3),
    objetivo: String(formData.get("objetivo") ?? ""),
    observacoes: String(formData.get("observacoes") ?? ""),
    referencias: String(formData.get("referencias") ?? "")
      .split(/\s+/)
      .map((x) => x.trim())
      .filter(Boolean),
    conjuntoAlvo: String(formData.get("conjuntoAlvo") ?? ""),
  });
  if (!p.success) redirect(comParam(voltar, `criErro=${encodeURIComponent(p.error.errors[0].message)}`));
  try {
    await pedirCriativo(clientId, p.data, { origem: "MANUAL", userId: u.id ?? null });
  } catch (e) {
    redirect(comParam(voltar, `criErro=${encodeURIComponent(msg(e))}`));
  }
  revalidar(voltar);
  redirect(comParam(voltar, "criOk=pedido"));
}

export async function decidirCriativoAction(id: string, voltar: string, formData: FormData) {
  const u = await usuario();
  const d = decisaoSchema.safeParse({
    acao: String(formData.get("acao") ?? ""),
    nota: String(formData.get("nota") ?? ""),
    aprovadas: formData.getAll("aprovadas").map(String),
    publicar: formData.get("publicar") === "1",
    conjuntoAlvo: String(formData.get("conjuntoAlvo") ?? ""),
  });
  if (!d.success) redirect(comParam(voltar, `criErro=${encodeURIComponent(d.error.errors[0].message)}`));
  let r: { status: string } | null = null;
  try {
    r = await decidirCriativo(id, d.data, u.name ?? "Dono");
  } catch (e) {
    if (!(e instanceof ErroCriativo)) throw e;
    redirect(comParam(voltar, `criErro=${encodeURIComponent(e.message)}`));
  }
  revalidar(voltar);
  redirect(comParam(voltar, `criOk=${r!.status}`));
}

export async function cancelarCriativoAction(id: string, voltar: string) {
  await usuario();
  let erro = "";
  try {
    await cancelarCriativo(id);
  } catch (e) {
    erro = msg(e);
  }
  revalidar(voltar);
  redirect(erro ? comParam(voltar, `criErro=${encodeURIComponent(erro)}`) : voltar);
}

export async function refazerCriativoAction(id: string, voltar: string) {
  await usuario();
  let erro = "";
  try {
    await refazerCriativo(id);
  } catch (e) {
    erro = msg(e);
  }
  revalidar(voltar);
  redirect(erro ? comParam(voltar, `criErro=${encodeURIComponent(erro)}`) : voltar);
}

export async function salvarConfigCriativosAction(formData: FormData) {
  await usuario();
  const teto = Math.round(Number(formData.get("teto")));
  if (!Number.isFinite(teto) || teto < 0 || teto > 100000)
    redirect(`/gestor-ia/criativos?criErro=${encodeURIComponent("Teto inválido.")}`);
  const automaticos = formData.get("automaticos") === "1";
  const atual = await prisma.perfilAgencia.findUnique({ where: { id: "agencia" }, select: { id: true } });
  if (!atual) redirect(`/gestor-ia/criativos?criErro=${encodeURIComponent("Cadastre antes o perfil da agência.")}`);
  await prisma.perfilAgencia.update({ where: { id: "agencia" }, data: { criativosTetoMensal: teto, criativosAutomaticos: automaticos } });
  revalidar("/gestor-ia/criativos");
  redirect("/gestor-ia/criativos?criOk=config");
}
