// Documentos do cliente (etapa 5 do playbook vivo).
//  - Perfil da agência: a marca usada em todos os documentos.
//  - Pedidos: o usuário pede (CRM ou conector); a tarefa agendada do Claude
//    gera seguindo a skill atual do playbook, salva na pasta do cliente no
//    Drive e registra aqui o link.
//  - Briefing online: link público que o cliente responde; as respostas
//    alimentam o cadastro (ticket, margem) e viram o pedido do resumo.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma, type TipoDocumento } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ErroPlaybook, lerItem } from "@/lib/playbook";
import { parseValorBR } from "@/lib/finance";

export class ErroDocumento extends Error {}

export const TIPOS_DOCUMENTO = ["BRIEFING", "PLANO_MIDIA", "PROPOSTA", "CONTRATO", "APRESENTACAO"] as const;

export const ROTULO_DOCUMENTO: Record<TipoDocumento, string> = {
  BRIEFING: "Briefing (resumo)",
  PLANO_MIDIA: "Plano de mídia e verba",
  PROPOSTA: "Proposta comercial",
  CONTRATO: "Contrato",
  APRESENTACAO: "Apresentação mensal",
};

// Skill do playbook que define cada documento. O conteúdo da skill (e do
// motor de documentos) fica no banco, nunca no código.
export const SKILL_DOCUMENTO: Record<TipoDocumento, string> = {
  BRIEFING: "trafego-pro-briefing-cliente",
  PLANO_MIDIA: "trafego-pro-plano-midia-verba",
  PROPOSTA: "trafego-pro-proposta-gestao-trafego",
  CONTRATO: "trafego-pro-contrato-gestao-trafego",
  APRESENTACAO: "trafego-pro-apresentacao-mensal",
};
export const SKILL_MOTOR = "trafego-pro-motor-documentos";
export const SKILL_FORMULARIO = SKILL_DOCUMENTO.BRIEFING;
export const ARQUIVO_FORMULARIO = "formulario-online.json";

export const ROTULO_STATUS_DOC = {
  PEDIDO: "Na fila",
  GERANDO: "Gerando",
  PRONTO: "Pronto",
  ERRO: "Erro",
  CANCELADO: "Cancelado",
} as const;

const MAX_TENTATIVAS = 3;
const LEASE_MS = 30 * 60 * 1000;

// ---------------------------------------------------------------------------
// Perfil da agência
// ---------------------------------------------------------------------------

export const perfilSchema = z.object({
  nome: z.string().trim().min(1, "Informe o nome da agência").max(120),
  corPrimaria: z.string().trim().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Cor principal inválida (use #RRGGBB)"),
  corSecundaria: z.string().trim().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Cor secundária inválida (use #RRGGBB)"),
  fonte: z.string().trim().min(1).max(60).default("Inter"),
  site: z.string().trim().max(200).optional(),
  email: z.string().trim().max(200).optional(),
  whatsapp: z.string().trim().max(40).optional(),
  instagram: z.string().trim().max(100).optional(),
  responsavelNome: z.string().trim().max(120).optional(),
  responsavelCargo: z.string().trim().max(120).optional(),
  cnpj: z.string().trim().max(30).optional(),
  cidadeUf: z.string().trim().max(120).optional(),
  pastaClientesDriveId: z.string().trim().max(200).optional(),
});
export type PerfilEntrada = z.infer<typeof perfilSchema>;

// Aceita o link da pasta do Drive ou só o id.
export function idDaPastaDrive(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}
export const linkPastaDrive = (id: string) => `https://drive.google.com/drive/folders/${id}`;

export async function carregarPerfil() {
  return prisma.perfilAgencia.findUnique({ where: { id: "agencia" } });
}

const vazio = (v?: string | null) => (v && v.trim() ? v.trim() : null);

export async function salvarPerfil(
  dados: PerfilEntrada,
  logo?: { bytes: Buffer; tipo: string } | "remover"
) {
  const pasta = dados.pastaClientesDriveId ? idDaPastaDrive(dados.pastaClientesDriveId) : null;
  if (dados.pastaClientesDriveId?.trim() && !pasta)
    throw new ErroDocumento("Link da pasta do Drive inválido.");
  const campos = {
    nome: dados.nome,
    corPrimaria: dados.corPrimaria,
    corSecundaria: dados.corSecundaria,
    fonte: dados.fonte || "Inter",
    site: vazio(dados.site),
    email: vazio(dados.email),
    whatsapp: vazio(dados.whatsapp),
    instagram: vazio(dados.instagram),
    responsavelNome: vazio(dados.responsavelNome),
    responsavelCargo: vazio(dados.responsavelCargo),
    cnpj: vazio(dados.cnpj),
    cidadeUf: vazio(dados.cidadeUf),
    pastaClientesDriveId: pasta,
    ...(logo === "remover"
      ? { logo: null, logoTipo: null }
      : logo
        ? { logo: logo.bytes, logoTipo: logo.tipo }
        : {}),
  };
  return prisma.perfilAgencia.upsert({
    where: { id: "agencia" },
    create: { id: "agencia", ...campos },
    update: campos,
  });
}

// Atualização parcial (API e conector): o que não vier mantém o valor atual;
// "" apaga o campo opcional.
export async function atualizarPerfil(
  novos: Partial<PerfilEntrada>,
  logo?: { bytes: Buffer; tipo: string } | "remover"
) {
  const atual = await carregarPerfil();
  const base: Record<string, string | undefined> = {
    nome: atual?.nome,
    corPrimaria: atual?.corPrimaria ?? "#0066FF",
    corSecundaria: atual?.corSecundaria ?? "#0B0E1A",
    fonte: atual?.fonte ?? "Inter",
  };
  for (const k of ["site", "email", "whatsapp", "instagram", "responsavelNome", "responsavelCargo", "cnpj", "cidadeUf", "pastaClientesDriveId"] as const)
    base[k] = atual?.[k] ?? undefined;
  const juntos = perfilSchema.safeParse({
    ...base,
    ...Object.fromEntries(Object.entries(novos).filter(([, v]) => v !== undefined)),
  });
  if (!juntos.success) throw new ErroDocumento(juntos.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "));
  return salvarPerfil(juntos.data, logo);
}

// WhatsApp no formato do kit: +55 DD NNNNN-NNNN.
function whatsappKit(v: string | null): string {
  const d = (v ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (d.length === 11) return `+55 ${d.slice(0, 2)} ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `+55 ${d.slice(0, 2)} ${d.slice(2, 6)}-${d.slice(6)}`;
  return v ?? "";
}

// perfil-agencia.json no formato que o motor de documentos lê.
export function perfilKit(p: NonNullable<Awaited<ReturnType<typeof carregarPerfil>>>) {
  const ext = p.logoTipo === "image/jpeg" ? "jpg" : "png";
  return {
    nome: p.nome,
    logo_path: p.logo ? `logo.${ext}` : "",
    cor_primaria: p.corPrimaria,
    cor_secundaria: p.corSecundaria,
    fonte: p.fonte,
    contatos: {
      site: p.site ?? "",
      email: p.email ?? "",
      whatsapp: whatsappKit(p.whatsapp),
      instagram: p.instagram ?? "",
    },
    responsavel: { nome: p.responsavelNome ?? "", cargo: p.responsavelCargo ?? "" },
    cnpj: p.cnpj ?? "",
    cidade_uf: p.cidadeUf ?? "",
    idioma: "pt-BR",
    moeda: "BRL",
  };
}

// ---------------------------------------------------------------------------
// Formulário do briefing (vem do playbook, versão atual)
// ---------------------------------------------------------------------------

const campoSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  rotulo: z.string(),
  dica: z.string().optional().default(""),
  exemplo: z.string().optional().default(""),
  essencial: z.boolean().optional().default(false),
  tipo: z.enum(["texto", "longo", "moeda", "percentual", "numero"]).default("texto"),
});
export const formularioSchema = z.object({
  formato: z.literal(1),
  titulo: z.string(),
  introducao: z.string().optional().default(""),
  secoes: z.array(z.object({ titulo: z.string(), campos: z.array(campoSchema).min(1) })).min(1),
  acessos: z
    .object({
      titulo: z.string(),
      colunas: z.array(z.string()).optional(),
      itens: z.array(z.object({ id: z.string().regex(/^[a-z0-9_]+$/), plataforma: z.string(), oque: z.string(), nivel: z.string() })),
    })
    .optional(),
  mapa_cliente: z.record(z.enum(["ticketMedio", "margemPct"])).optional(),
});
export type Formulario = z.infer<typeof formularioSchema>;

export async function carregarFormulario(): Promise<{ modelo: Formulario; versao: number } | { erro: string }> {
  try {
    const { versao } = await lerItem(SKILL_FORMULARIO);
    const bruto = versao.arquivos[ARQUIVO_FORMULARIO];
    if (!bruto)
      return { erro: `A skill de briefing (versão ${versao.numero}) ainda não tem o formulário online (${ARQUIVO_FORMULARIO}). Aprove a proposta no Playbook.` };
    const p = formularioSchema.safeParse(JSON.parse(bruto));
    if (!p.success) return { erro: `Formulário online inválido no playbook: ${p.error.errors[0]?.message}` };
    return { modelo: p.data, versao: versao.numero };
  } catch (e) {
    if (e instanceof ErroPlaybook || e instanceof SyntaxError) return { erro: e.message };
    throw e;
  }
}

export async function criarBriefing(clientId: string) {
  const f = await carregarFormulario();
  if ("erro" in f) throw new ErroDocumento(f.erro);
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!c) throw new ErroDocumento("Cliente não encontrado.");
  return prisma.briefing.create({
    data: {
      clientId,
      token: randomBytes(24).toString("base64url"),
      modelo: f.modelo as unknown as Prisma.InputJsonValue,
      modeloVersao: f.versao,
    },
  });
}

export async function briefingPorToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const b = await prisma.briefing.findUnique({
    where: { token },
    include: { client: { select: { nomeRazaoSocial: true } } },
  });
  if (!b) return null;
  const modelo = formularioSchema.safeParse(b.modelo);
  return modelo.success ? { ...b, modelo: modelo.data } : null;
}

export type Respostas = { campos: Record<string, string>; acessos: Record<string, boolean> };

// Número BR ("1.234,56", "45%", "R$ 280") -> number.
function numeroBR(v: string): number | null {
  const s = v.replace(/[R$\s%]/gi, "");
  if (!s || !/^[\d.,-]+$/.test(s)) return null;
  return s.includes(",") ? parseValorBR(s) : Number.isFinite(Number(s)) ? Number(s) : null;
}

// Recebe as respostas do link público. Só uma vez: depois de respondido, o
// link mostra o agradecimento.
export async function responderBriefing(token: string, entrada: Respostas) {
  const b = await briefingPorToken(token);
  if (!b) throw new ErroDocumento("Link inválido.");
  if (b.status === "RESPONDIDO") throw new ErroDocumento("Este briefing já foi respondido. Obrigado!");

  const ids = new Set(b.modelo.secoes.flatMap((s) => s.campos.map((c) => c.id)));
  const campos: Record<string, string> = {};
  for (const [k, v] of Object.entries(entrada.campos ?? {})) {
    if (!ids.has(k) || typeof v !== "string") continue;
    const t = v.trim().slice(0, 4000);
    if (t) campos[k] = t;
  }
  const idsAcesso = new Set(b.modelo.acessos?.itens.map((i) => i.id) ?? []);
  const acessos: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(entrada.acessos ?? {})) if (idsAcesso.has(k)) acessos[k] = v === true;
  if (Object.keys(campos).length === 0) throw new ErroDocumento("Preencha pelo menos um campo.");

  // Atualiza só se continuar ENVIADO (dois envios ao mesmo tempo).
  const r = await prisma.briefing.updateMany({
    where: { id: b.id, status: "ENVIADO" },
    data: { status: "RESPONDIDO", respondidoEm: new Date(), respostas: { campos, acessos } },
  });
  if (r.count === 0) throw new ErroDocumento("Este briefing já foi respondido. Obrigado!");

  await aplicarNoCadastro(b.clientId, b.modelo, campos);
  await pedirDocumento({ clientId: b.clientId, tipo: "BRIEFING", briefingId: b.id, observacoes: "Resumo do briefing respondido pelo cliente." });
  return { ok: true };
}

// Ticket e margem respondidos entram no cadastro quando estão vazios; se já
// houver valor diferente, fica só a nota (o usuário decide).
async function aplicarNoCadastro(clientId: string, modelo: Formulario, campos: Record<string, string>) {
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { ticketMedio: true, margemPct: true } });
  if (!c) return;
  const dados: { ticketMedio?: number; margemPct?: number } = {};
  const avisos: string[] = [];
  for (const [campo, destino] of Object.entries(modelo.mapa_cliente ?? {})) {
    const bruto = campos[campo];
    if (!bruto) continue;
    let n = numeroBR(bruto);
    if (n == null || n < 0) continue;
    if (destino === "margemPct") {
      if (n > 0 && n <= 1 && !bruto.includes("%")) n = n * 100;
      if (n > 100) continue;
    }
    const atual = c[destino] == null ? null : Number(c[destino]);
    const rot = destino === "ticketMedio" ? "ticket médio" : "margem";
    if (atual == null) dados[destino] = Math.round(n * 100) / 100;
    else if (Math.abs(atual - n) > 0.009) avisos.push(`${rot}: cadastro ${atual}, briefing ${n}`);
  }
  if (Object.keys(dados).length) await prisma.client.update({ where: { id: clientId }, data: dados });
  const partes = ["Cliente respondeu o briefing online."];
  if (dados.ticketMedio != null || dados.margemPct != null)
    partes.push(
      `Preenchido no cadastro: ${[
        dados.ticketMedio != null ? `ticket médio ${dados.ticketMedio}` : null,
        dados.margemPct != null ? `margem ${dados.margemPct}%` : null,
      ]
        .filter(Boolean)
        .join(", ")}.`
    );
  if (avisos.length) partes.push(`Diferente do cadastro (confira): ${avisos.join("; ")}.`);
  await prisma.clientNote.create({ data: { clientId, conteudo: `[Briefing] ${partes.join(" ")}` } }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Pedidos de documento
// ---------------------------------------------------------------------------

export async function pedirDocumento(p: {
  clientId: string;
  tipo: TipoDocumento;
  observacoes?: string | null;
  briefingId?: string | null;
  userId?: string | null;
}) {
  const c = await prisma.client.findUnique({ where: { id: p.clientId }, select: { id: true } });
  if (!c) throw new ErroDocumento("Cliente não encontrado.");
  // Um pedido aberto por cliente e tipo: o segundo clique não duplica.
  const aberto = await prisma.documento.findFirst({
    where: { clientId: p.clientId, tipo: p.tipo, status: { in: ["PEDIDO", "GERANDO"] } },
  });
  if (aberto) {
    if (p.observacoes?.trim() && p.observacoes.trim() !== aberto.observacoes)
      return prisma.documento.update({
        where: { id: aberto.id },
        data: {
          observacoes: [aberto.observacoes, p.observacoes.trim()].filter(Boolean).join("\n"),
          ...(p.briefingId ? { briefingId: p.briefingId } : {}),
        },
      });
    return aberto;
  }
  return prisma.documento.create({
    data: {
      clientId: p.clientId,
      tipo: p.tipo,
      observacoes: p.observacoes?.trim() || null,
      briefingId: p.briefingId ?? null,
      pedidoPorId: p.userId ?? null,
    },
  });
}

export async function cancelarDocumento(id: string) {
  const r = await prisma.documento.updateMany({
    where: { id, status: { in: ["PEDIDO", "ERRO"] } },
    data: { status: "CANCELADO" },
  });
  if (r.count === 0) throw new ErroDocumento("Só dá para cancelar um pedido na fila ou com erro.");
}

// Tira da lista um documento pronto (ex.: versão errada). Os arquivos no
// Drive não são apagados por aqui; o registro some da ficha e deixa de
// servir de "documento anterior" para as próximas gerações.
export async function removerDocumento(id: string) {
  const d = await prisma.documento.findUnique({ where: { id }, select: { status: true, clientId: true, titulo: true, tipo: true } });
  if (!d) throw new ErroDocumento("Documento não encontrado.");
  if (d.status === "PEDIDO" || d.status === "GERANDO")
    throw new ErroDocumento("Esse documento ainda está na fila; use Cancelar pedido.");
  if (d.status === "CANCELADO") return;
  await prisma.documento.update({ where: { id }, data: { status: "CANCELADO", travadoAte: null } });
  await prisma.clientNote
    .create({
      data: {
        clientId: d.clientId,
        conteudo: `[Documentos] ${d.titulo ?? ROTULO_DOCUMENTO[d.tipo]} removido da lista (os arquivos no Drive não são apagados pelo CRM).`,
      },
    })
    .catch(() => {});
}

export async function refazerDocumento(id: string) {
  const r = await prisma.documento.updateMany({
    where: { id, status: "ERRO" },
    data: { status: "PEDIDO", tentativas: 0, erro: null, travadoAte: null },
  });
  if (r.count === 0) throw new ErroDocumento("Só dá para refazer um pedido com erro.");
}

// Tudo o que a tarefa agendada precisa para gerar um documento.
export async function contextoDocumento(id: string) {
  const d = await prisma.documento.findUnique({
    where: { id },
    include: {
      pedidoPor: { select: { nome: true } },
      client: {
        include: {
          contatos: { select: { tipo: true, valor: true, principal: true } },
          servicos: { include: { service: { select: { nome: true } } } },
          stage: { select: { nome: true } },
          notas: { orderBy: { criadoEm: "desc" }, take: 15, select: { conteudo: true, criadoEm: true } },
          auditorias: {
            orderBy: { criadoEm: "desc" },
            take: 2,
            select: { id: true, plataforma: true, notaGeral: true, cobertura: true, status: true, criadoEm: true },
          },
        },
      },
    },
  });
  if (!d) throw new ErroDocumento("Documento não encontrado.");
  const c = d.client;
  const [perfil, briefing, anteriores, skill] = await Promise.all([
    carregarPerfil(),
    d.briefingId
      ? prisma.briefing.findUnique({ where: { id: d.briefingId } })
      : prisma.briefing.findFirst({ where: { clientId: c.id, status: "RESPONDIDO" }, orderBy: { respondidoEm: "desc" } }),
    prisma.documento.findMany({
      where: { clientId: c.id, status: "PRONTO", id: { not: d.id } },
      orderBy: { geradoEm: "desc" },
      take: 10,
      select: { tipo: true, titulo: true, arquivos: true, resumo: true, geradoEm: true, skillVersao: true },
    }),
    lerItem(SKILL_DOCUMENTO[d.tipo])
      .then(({ item, versao }) => ({ slug: item.slug, versao: versao.numero, vencido: item.vencido }))
      .catch(() => null),
  ]);
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    documento: {
      id: d.id,
      tipo: d.tipo,
      rotulo: ROTULO_DOCUMENTO[d.tipo],
      status: d.status,
      observacoes: d.observacoes,
      pedidoPor: d.pedidoPor?.nome ?? null,
      criadoEm: d.criadoEm,
      tentativas: d.tentativas,
    },
    skill: skill ?? { slug: SKILL_DOCUMENTO[d.tipo], versao: null, vencido: false },
    motor: SKILL_MOTOR,
    cliente: {
      id: c.id,
      nome: c.nomeRazaoSocial,
      cnpj: c.cnpj,
      nicho: c.nicho,
      cidade: c.cidade,
      estado: c.estado,
      categoria: c.categoria,
      etapa: c.stage?.nome ?? null,
      inicioContrato: c.dataInicioContrato,
      fimContrato: c.dataFimContrato,
      valorMensal: n(c.valorMensal),
      diaVencimento: c.diaVencimento,
      servicos: c.servicos.map((s) => s.service.nome),
      contatos: c.contatos,
      metas: {
        tipoConta: c.tipoConta,
        cpaAlvo: n(c.cpaAlvo),
        roasAlvo: n(c.roasAlvo),
        ticketMedio: n(c.ticketMedio),
        margemPct: n(c.margemPct),
      },
      nobreakAdsClientId: c.nobreakAdsClientId,
      pastaDriveId: c.pastaDriveId,
      observacoes: c.observacoes,
      notasRecentes: c.notas,
      auditorias: c.auditorias,
    },
    briefing: briefing
      ? {
          id: briefing.id,
          status: briefing.status,
          respondidoEm: briefing.respondidoEm,
          modeloVersao: briefing.modeloVersao,
          respostas: briefing.respostas,
        }
      : null,
    documentosAnteriores: anteriores,
    agencia: perfil
      ? { perfil: perfilKit(perfil), temLogo: !!perfil.logo, pastaClientesDriveId: perfil.pastaClientesDriveId }
      : null,
  };
}

// A tarefa agendada assume até `limite` pedidos (trava de 30 min por pedido,
// para duas execuções não gerarem o mesmo documento).
export async function assumirPedidos(limite = 3) {
  const agora = new Date();
  const candidatos = await prisma.documento.findMany({
    where: {
      tentativas: { lt: MAX_TENTATIVAS },
      OR: [{ status: "PEDIDO" }, { status: "GERANDO", travadoAte: { lt: agora } }],
    },
    orderBy: { criadoEm: "asc" },
    take: limite * 3,
    select: { id: true },
  });
  const ids: string[] = [];
  for (const { id } of candidatos) {
    if (ids.length >= limite) break;
    const r = await prisma.documento.updateMany({
      where: {
        id,
        tentativas: { lt: MAX_TENTATIVAS },
        OR: [{ status: "PEDIDO" }, { status: "GERANDO", travadoAte: { lt: agora } }],
      },
      data: { status: "GERANDO", travadoAte: new Date(Date.now() + LEASE_MS), tentativas: { increment: 1 } },
    });
    if (r.count === 1) ids.push(id);
  }
  return Promise.all(ids.map((id) => contextoDocumento(id)));
}

export const arquivoSchema = z.object({
  nome: z.string().min(1).max(200),
  formato: z.string().min(1).max(10),
  driveId: z.string().max(200).optional(),
  url: z.string().url().max(500),
});
export const conclusaoSchema = z.object({
  titulo: z.string().min(1).max(200),
  arquivos: z.array(arquivoSchema).min(1).max(10),
  resumo: z.string().max(4000).optional(),
  skillVersao: z.number().int().positive().optional(),
});

export async function concluirDocumento(id: string, dados: z.infer<typeof conclusaoSchema>) {
  const d = await prisma.documento.findUnique({ where: { id }, select: { status: true, clientId: true, tipo: true } });
  if (!d) throw new ErroDocumento("Documento não encontrado.");
  if (d.status === "CANCELADO") throw new ErroDocumento("O pedido foi cancelado.");
  await prisma.documento.update({
    where: { id },
    data: {
      status: "PRONTO",
      titulo: dados.titulo,
      arquivos: dados.arquivos as unknown as Prisma.InputJsonValue,
      resumo: dados.resumo ?? null,
      skillSlug: SKILL_DOCUMENTO[d.tipo],
      skillVersao: dados.skillVersao ?? null,
      erro: null,
      travadoAte: null,
      geradoEm: new Date(),
    },
  });
  const links = dados.arquivos.map((a) => `${a.nome}: ${a.url}`).join(" | ");
  await prisma.clientNote
    .create({ data: { clientId: d.clientId, conteudo: `[Documentos] ${dados.titulo} pronto. ${links}` } })
    .catch(() => {});
  return { ok: true };
}

export async function falharDocumento(id: string, erro: string) {
  const d = await prisma.documento.findUnique({ where: { id }, select: { tentativas: true, status: true } });
  if (!d) throw new ErroDocumento("Documento não encontrado.");
  if (d.status === "PRONTO" || d.status === "CANCELADO") return { status: d.status };
  const status = d.tentativas >= MAX_TENTATIVAS ? "ERRO" : "PEDIDO";
  await prisma.documento.update({
    where: { id },
    data: { status, erro: erro.slice(0, 2000), travadoAte: null },
  });
  return { status };
}

export async function definirPastaCliente(clientId: string, pasta: string | null) {
  const id = pasta ? idDaPastaDrive(pasta) : null;
  if (pasta?.trim() && !id) throw new ErroDocumento("Link da pasta do Drive inválido.");
  await prisma.client.update({ where: { id: clientId }, data: { pastaDriveId: id } });
  return id;
}
