// Playbook da agência: skills, regras, rotinas e catálogos que o Gestor IA e
// o Claude seguem. Nada é fixo: toda mudança vira versão nova (com motivo e
// fontes), o Claude propõe atualizações e o dono aprova. Itens têm prazo de
// revisão para não ficarem ultrapassados.
import { createHash } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const TIPOS_ITEM = ["SKILL", "REGRA", "HABILIDADE", "ROTINA", "FLUXO", "AGENTE", "REFERENCIA"] as const;
export const TIPOS_PROPOSTA = ["ALTERAR", "CRIAR", "ARQUIVAR", "REVALIDAR"] as const;
export type TipoProposta = (typeof TIPOS_PROPOSTA)[number];
export const REVISAR_DIAS = 90;
// Limites de tamanho (o conteúdo vai para o banco e para o contexto do Claude).
const MAX_CONTEUDO = 400_000;
const MAX_ARQUIVOS_TOTAL = 3_000_000;

export type Arquivos = Record<string, string>;

export class ErroPlaybook extends Error {}

const SLUG = /^[a-z0-9][a-z0-9-]{1,80}$/;

export const revisarEmDe = (d = new Date()) => new Date(d.getTime() + REVISAR_DIAS * 86_400_000);

export function hashConteudo(conteudo: string, arquivos: Arquivos) {
  const ordenado = Object.keys(arquivos)
    .sort()
    .map((k) => [k, arquivos[k]]);
  return createHash("sha256").update(JSON.stringify([conteudo, ordenado])).digest("hex");
}

export function arquivosDe(v: Prisma.JsonValue | null | undefined): Arquivos {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Arquivos = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") out[k] = val;
  return out;
}

function validarArquivos(arquivos: Arquivos) {
  let total = 0;
  for (const [k, v] of Object.entries(arquivos)) {
    if (!k || k.length > 300 || k.startsWith("/") || k.includes("..")) throw new ErroPlaybook(`Caminho inválido: ${k}`);
    total += v.length;
  }
  if (total > MAX_ARQUIVOS_TOTAL) throw new ErroPlaybook("Arquivos grandes demais para o playbook.");
}

const vencido = (i: { revisarEm: Date | null }) => Boolean(i.revisarEm && i.revisarEm < new Date());

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------
export async function listarItens(f: { tipo?: string; categoria?: string; busca?: string; incluirInativos?: boolean } = {}) {
  const where: Prisma.PlaybookItemWhereInput = {};
  if (!f.incluirInativos) where.ativo = true;
  if (f.tipo) where.tipo = f.tipo;
  if (f.categoria) where.categoria = f.categoria;
  if (f.busca)
    where.OR = [
      { titulo: { contains: f.busca, mode: "insensitive" } },
      { descricao: { contains: f.busca, mode: "insensitive" } },
      { slug: { contains: f.busca, mode: "insensitive" } },
    ];
  const itens = await prisma.playbookItem.findMany({
    where,
    orderBy: [{ origem: "asc" }, { tipo: "asc" }, { titulo: "asc" }],
    include: { _count: { select: { propostas: { where: { status: "PENDENTE" } } } } },
  });
  return itens.map((i) => ({
    id: i.id,
    slug: i.slug,
    tipo: i.tipo,
    categoria: i.categoria,
    titulo: i.titulo,
    descricao: i.descricao,
    origem: i.origem,
    ativo: i.ativo,
    versao: i.versaoAtual,
    verificadoEm: i.verificadoEm,
    revisarEm: i.revisarEm,
    vencido: vencido(i),
    propostasPendentes: i._count.propostas,
    atualizadoEm: i.atualizadoEm,
  }));
}

export async function lerItem(slug: string, versao?: number) {
  const item = await prisma.playbookItem.findUnique({ where: { slug } });
  if (!item) throw new ErroPlaybook(`Item "${slug}" não existe no playbook.`);
  const v = await prisma.playbookVersao.findUnique({
    where: { itemId_numero: { itemId: item.id, numero: versao ?? item.versaoAtual } },
  });
  if (!v) throw new ErroPlaybook(`Versão ${versao} não existe.`);
  return { item: { ...item, vencido: vencido(item) }, versao: { ...v, arquivos: arquivosDe(v.arquivos) } };
}

export async function historico(itemId: string) {
  return prisma.playbookVersao.findMany({
    where: { itemId },
    orderBy: { numero: "desc" },
    select: { id: true, numero: true, motivo: true, fontes: true, autor: true, criadoEm: true },
  });
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------
type NovaVersao = {
  conteudo: string;
  arquivos: Arquivos;
  motivo: string;
  fontes?: string[];
  autor: string;
  autorUserId?: string | null;
};

// Cria a próxima versão do item (se o conteúdo mudou) e renova o prazo de revisão.
export async function salvarVersao(itemId: string, n: NovaVersao) {
  if (n.conteudo.length > MAX_CONTEUDO) throw new ErroPlaybook("Conteúdo grande demais.");
  validarArquivos(n.arquivos);
  const hash = hashConteudo(n.conteudo, n.arquivos);
  return prisma.$transaction(async (tx) => {
    const item = await tx.playbookItem.findUniqueOrThrow({ where: { id: itemId } });
    const atual = await tx.playbookVersao.findUnique({
      where: { itemId_numero: { itemId, numero: item.versaoAtual } },
      select: { hash: true },
    });
    if (atual?.hash === hash) return { numero: item.versaoAtual, semMudanca: true };
    const ultima = await tx.playbookVersao.aggregate({ where: { itemId }, _max: { numero: true } });
    const numero = (ultima._max.numero ?? 0) + 1;
    await tx.playbookVersao.create({
      data: {
        itemId,
        numero,
        conteudo: n.conteudo,
        arquivos: n.arquivos,
        hash,
        motivo: n.motivo,
        fontes: n.fontes ?? [],
        autor: n.autor,
        autorUserId: n.autorUserId ?? null,
      },
    });
    const agora = new Date();
    await tx.playbookItem.update({
      where: { id: itemId },
      data: { versaoAtual: numero, verificadoEm: agora, revisarEm: revisarEmDe(agora) },
    });
    return { numero, semMudanca: false };
  });
}

export type ItemImportado = {
  slug: string;
  tipo: string;
  categoria: string;
  titulo: string;
  descricao: string;
  origem: string;
  conteudo: string;
  arquivos?: Arquivos;
};

// Importa (ou reimporta) um item do pacote. Item novo entra direto; se já
// existe e o pacote mudou, vira PROPOSTA — nunca sobrescreve ajustes da Focus.
export async function importarItem(d: ItemImportado) {
  if (!SLUG.test(d.slug)) throw new ErroPlaybook(`Slug inválido: ${d.slug}`);
  if (!(TIPOS_ITEM as readonly string[]).includes(d.tipo)) throw new ErroPlaybook(`Tipo inválido: ${d.tipo}`);
  const arquivos = d.arquivos ?? {};
  const existe = await prisma.playbookItem.findUnique({ where: { slug: d.slug } });
  if (!existe) {
    const item = await prisma.playbookItem.create({
      data: {
        slug: d.slug,
        tipo: d.tipo,
        categoria: d.categoria,
        titulo: d.titulo,
        descricao: d.descricao,
        origem: d.origem,
        versaoAtual: 0,
      },
    });
    await salvarVersao(item.id, { conteudo: d.conteudo, arquivos, motivo: "Importação do pacote", autor: "Importação" });
    return "criado" as const;
  }
  const atual = await prisma.playbookVersao.findUnique({
    where: { itemId_numero: { itemId: existe.id, numero: existe.versaoAtual } },
    select: { hash: true },
  });
  if (atual?.hash === hashConteudo(d.conteudo, arquivos)) return "igual" as const;
  const jaProposto = await prisma.playbookProposta.findFirst({
    where: { itemId: existe.id, status: "PENDENTE", propostoPor: "Importação" },
  });
  if (jaProposto) await prisma.playbookProposta.update({ where: { id: jaProposto.id }, data: { status: "SUBSTITUIDA" } });
  await prisma.playbookProposta.create({
    data: {
      itemId: existe.id,
      tipo: "ALTERAR",
      resumo: "Nova versão do pacote",
      motivo: "O pacote importado mudou em relação à versão em uso. Revise antes de aplicar para não perder ajustes da Focus.",
      fontes: [d.origem],
      conteudo: d.conteudo,
      arquivos,
      baseVersao: existe.versaoAtual,
      propostoPor: "Importação",
    },
  });
  return "proposta" as const;
}

export type NovaProposta = {
  slug?: string;
  tipo: TipoProposta;
  resumo: string;
  motivo: string;
  fontes?: string[];
  conteudo?: string;
  arquivos?: Record<string, string | null>;
  dadosItem?: { slug: string; tipo: string; categoria: string; titulo: string; descricao: string };
  propostoPor: string;
};

export async function proporMudanca(p: NovaProposta) {
  if (!p.resumo.trim() || !p.motivo.trim()) throw new ErroPlaybook("Informe resumo e motivo.");
  let itemId: string | null = null;
  let baseVersao: number | null = null;
  if (p.tipo === "CRIAR") {
    const d = p.dadosItem;
    if (!d || !SLUG.test(d.slug) || !d.titulo?.trim()) throw new ErroPlaybook("Para criar, informe dados do item (slug, tipo, categoria, título, descrição).");
    if (!(TIPOS_ITEM as readonly string[]).includes(d.tipo)) throw new ErroPlaybook(`Tipo inválido: ${d.tipo}`);
    if (await prisma.playbookItem.findUnique({ where: { slug: d.slug } })) throw new ErroPlaybook(`Já existe "${d.slug}".`);
    if (!p.conteudo?.trim()) throw new ErroPlaybook("Informe o conteúdo do item novo.");
  } else {
    if (!p.slug) throw new ErroPlaybook("Informe o slug do item.");
    const item = await prisma.playbookItem.findUnique({ where: { slug: p.slug } });
    if (!item) throw new ErroPlaybook(`Item "${p.slug}" não existe.`);
    itemId = item.id;
    baseVersao = item.versaoAtual;
    if (p.tipo === "ALTERAR" && p.conteudo === undefined && !p.arquivos)
      throw new ErroPlaybook("Informe o novo conteúdo ou os arquivos alterados.");
  }
  if (p.conteudo && p.conteudo.length > MAX_CONTEUDO) throw new ErroPlaybook("Conteúdo grande demais.");
  const r = await prisma.playbookProposta.create({
    data: {
      itemId,
      tipo: p.tipo,
      resumo: p.resumo.trim(),
      motivo: p.motivo.trim(),
      fontes: (p.fontes ?? []).filter(Boolean).slice(0, 20),
      conteudo: p.conteudo ?? null,
      arquivos: p.arquivos ?? undefined,
      dadosItem: p.dadosItem ?? undefined,
      baseVersao,
      propostoPor: p.propostoPor,
    },
  });
  return r.id;
}

function aplicarArquivos(base: Arquivos, mudancas: Prisma.JsonValue | null): Arquivos {
  const out = { ...base };
  if (mudancas && typeof mudancas === "object" && !Array.isArray(mudancas))
    for (const [k, v] of Object.entries(mudancas)) {
      if (v === null) delete out[k];
      else if (typeof v === "string") out[k] = v;
    }
  return out;
}

export async function resolverProposta(
  id: string,
  aprovar: boolean,
  quem: { id: string; nome: string },
  comentario?: string
) {
  const p = await prisma.playbookProposta.findUnique({ where: { id } });
  if (!p) throw new ErroPlaybook("Proposta não encontrada.");
  if (p.status !== "PENDENTE") throw new ErroPlaybook("Essa proposta já foi resolvida.");
  let resultado = "Recusada.";
  if (aprovar) {
    const motivo = `${p.resumo}. ${p.motivo}`;
    const autor = `${p.propostoPor} (aprovado por ${quem.nome})`;
    if (p.tipo === "CRIAR") {
      const d = p.dadosItem as { slug: string; tipo: string; categoria: string; titulo: string; descricao: string };
      const item = await prisma.playbookItem.create({
        data: { slug: d.slug, tipo: d.tipo, categoria: d.categoria, titulo: d.titulo, descricao: d.descricao, origem: "Focus", versaoAtual: 0 },
      });
      await salvarVersao(item.id, { conteudo: p.conteudo ?? "", arquivos: aplicarArquivos({}, p.arquivos), motivo, fontes: p.fontes, autor, autorUserId: quem.id });
      await prisma.playbookProposta.update({ where: { id }, data: { itemId: item.id } });
      resultado = `Item "${d.titulo}" criado.`;
    } else {
      const item = await prisma.playbookItem.findUniqueOrThrow({ where: { id: p.itemId! } });
      if (p.tipo === "ARQUIVAR") {
        await prisma.playbookItem.update({ where: { id: item.id }, data: { ativo: false } });
        resultado = `"${item.titulo}" arquivado.`;
      } else if (p.tipo === "REVALIDAR") {
        const agora = new Date();
        await prisma.playbookItem.update({ where: { id: item.id }, data: { verificadoEm: agora, revisarEm: revisarEmDe(agora) } });
        resultado = `"${item.titulo}" conferido; próxima revisão em ${REVISAR_DIAS} dias.`;
      } else {
        const { versao } = await lerItem(item.slug);
        const r = await salvarVersao(item.id, {
          conteudo: p.conteudo ?? versao.conteudo,
          arquivos: aplicarArquivos(versao.arquivos, p.arquivos),
          motivo,
          fontes: p.fontes,
          autor,
          autorUserId: quem.id,
        });
        resultado = r.semMudanca ? "Nada mudou em relação à versão atual." : `"${item.titulo}" atualizado para a versão ${r.numero}.`;
      }
    }
  }
  await prisma.playbookProposta.update({
    where: { id },
    data: {
      status: aprovar ? "APROVADA" : "RECUSADA",
      comentario: comentario?.trim() || null,
      resolvidoEm: new Date(),
      resolvidoPorId: quem.id,
    },
  });
  return resultado;
}

export async function listarPropostas(status: "PENDENTE" | "RESOLVIDAS" = "PENDENTE", limite = 50) {
  return prisma.playbookProposta.findMany({
    where: status === "PENDENTE" ? { status: "PENDENTE" } : { status: { in: ["APROVADA", "RECUSADA"] } },
    orderBy: status === "PENDENTE" ? { criadoEm: "asc" } : { resolvidoEm: "desc" },
    take: limite,
    include: {
      item: { select: { slug: true, titulo: true, versaoAtual: true } },
      resolvidoPor: { select: { nome: true } },
    },
  });
}

// ---------------------------------------------------------------------------
// Diferença linha a linha (para revisar propostas e versões)
// ---------------------------------------------------------------------------
export type LinhaDiff = { t: " " | "+" | "-"; l: string };

export function diffLinhas(antes: string, depois: string): LinhaDiff[] {
  const a = antes === "" ? [] : antes.split("\n");
  const b = depois === "" ? [] : depois.split("\n");
  // Corta prefixo e sufixo iguais (barato) antes do LCS.
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fimA = a.length;
  let fimB = b.length;
  while (fimA > ini && fimB > ini && a[fimA - 1] === b[fimB - 1]) {
    fimA--;
    fimB--;
  }
  const meioA = a.slice(ini, fimA);
  const meioB = b.slice(ini, fimB);
  const out: LinhaDiff[] = a.slice(0, ini).map((l) => ({ t: " ", l }));
  if (meioA.length * meioB.length > 4_000_000) {
    meioA.forEach((l) => out.push({ t: "-", l }));
    meioB.forEach((l) => out.push({ t: "+", l }));
  } else {
    const n = meioA.length;
    const m = meioB.length;
    const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i][j] = meioA[i] === meioB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (meioA[i] === meioB[j]) {
        out.push({ t: " ", l: meioA[i] });
        i++;
        j++;
      } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ t: "-", l: meioA[i++] });
      else out.push({ t: "+", l: meioB[j++] });
    }
    while (i < n) out.push({ t: "-", l: meioA[i++] });
    while (j < m) out.push({ t: "+", l: meioB[j++] });
  }
  a.slice(fimA).forEach((l) => out.push({ t: " ", l }));
  return out;
}

// Mantém só as mudanças com algumas linhas de contexto (para telas longas).
export function compactarDiff(d: LinhaDiff[], contexto = 3) {
  const manter = new Array(d.length).fill(false);
  d.forEach((x, i) => {
    if (x.t !== " ") for (let k = Math.max(0, i - contexto); k <= Math.min(d.length - 1, i + contexto); k++) manter[k] = true;
  });
  const out: (LinhaDiff | { t: "…"; l: string })[] = [];
  let pulando = 0;
  d.forEach((x, i) => {
    if (manter[i]) {
      if (pulando) out.push({ t: "…", l: `${pulando} linha(s) iguais` });
      pulando = 0;
      out.push(x);
    } else pulando++;
  });
  if (pulando) out.push({ t: "…", l: `${pulando} linha(s) iguais` });
  return out;
}

// Resumo de mudanças de arquivos entre duas versões.
export function mudancasArquivos(antes: Arquivos, depois: Arquivos) {
  const nomes = [...new Set([...Object.keys(antes), ...Object.keys(depois)])].sort();
  return nomes
    .map((n) => ({
      caminho: n,
      estado: !(n in antes) ? "novo" : !(n in depois) ? "removido" : antes[n] === depois[n] ? "igual" : "alterado",
    }))
    .filter((x) => x.estado !== "igual");
}
