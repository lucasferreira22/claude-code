"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Agente, StatusEquipe } from "@/lib/agentes";

const ROTULO_STATUS: Record<Agente["status"], string> = {
  trabalhando: "Trabalhando agora",
  aguardando: "Aguardando",
  atencao: "Precisa de você",
  em_breve: "Em breve",
};
const COR_STATUS: Record<Agente["status"], string> = {
  trabalhando: "#22C55E",
  aguardando: "#94A3B8",
  atencao: "#F59E0B",
  em_breve: "#64748B",
};

function quando(isoStr: string | null, futuro = false) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  const abs = d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const min = Math.round((d.getTime() - Date.now()) / 60000) * (futuro ? 1 : -1);
  const rel = min < 1 ? "agora" : min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} dias`;
  return `${abs} (${min < 1 ? "agora" : futuro ? `em ${rel}` : `há ${rel}`})`;
}

function useLargura() {
  const [w, setW] = useState(1024);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return w;
}

// Tempo da animação (pausa quando a aba está oculta ou o sistema pede menos movimento).
function useTempo() {
  const [t, setT] = useState(0);
  const ref = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    let ultimo = performance.now();
    const passo = (agora: number) => {
      raf = requestAnimationFrame(passo);
      if (document.hidden || agora - ultimo < 33) return;
      ref.current += (agora - ultimo) / 1000;
      ultimo = agora;
      setT(ref.current);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, []);
  return t;
}

export function AgentesOrbita({ dados }: { dados: StatusEquipe }) {
  const router = useRouter();
  const largura = useLargura();
  const celular = largura < 640;
  const t = useTempo();
  const [sel, setSel] = useState<string | null>(null);

  // Atualiza sozinho: mais rápido enquanto algum agente trabalha.
  const trabalhando = dados.agentes.some((a) => a.status === "trabalhando");
  useEffect(() => {
    const id = setInterval(() => router.refresh(), trabalhando ? 30_000 : 90_000);
    return () => clearInterval(id);
  }, [router, trabalhando]);

  const W = 1000;
  const H = celular ? 1400 : 820;
  const cx = W / 2;
  const cy = celular ? 590 : 385;
  const orbitas: Record<1 | 2 | 3, [number, number]> = celular
    ? { 1: [195, 205], 2: [315, 335], 3: [425, 465] }
    : { 1: [205, 125], 2: [330, 210], 3: [445, 292] };
  const fonte = celular ? 27 : 17;
  const raio = celular ? 40 : 28;
  const raioCentro = celular ? 108 : 70;
  // Fases por órbita: com 3 / 4 / 4 agentes, os vizinhos ficam sempre separados.
  const fase: Record<1 | 2 | 3, number> = { 1: Math.PI / 2, 2: Math.PI / 4, 3: 0 };

  const posicoes = useMemo(() => {
    const porOrbita = new Map<number, Agente[]>();
    for (const a of dados.agentes) porOrbita.set(a.orbita, [...(porOrbita.get(a.orbita) ?? []), a]);
    return porOrbita;
  }, [dados.agentes]);

  // Todas as órbitas giram juntas (uma volta a cada ~4 minutos).
  const pos = (a: Agente) => {
    const lista = posicoes.get(a.orbita) ?? [];
    const i = lista.findIndex((x) => x.id === a.id);
    const [rx, ry] = orbitas[a.orbita];
    const ang = fase[a.orbita] + (i / lista.length) * Math.PI * 2 + t * 0.026;
    return { x: cx + rx * Math.cos(ang), y: cy + ry * Math.sin(ang) };
  };
  // Nome sempre dentro da área visível.
  const xRotulo = (x: number, texto: string) => {
    const meio = (texto.length * fonte * 0.56) / 2 + 8;
    return Math.min(W - meio, Math.max(meio, x));
  };

  // Nomes: os ativos sempre aparecem; o de um "em breve" some se cruzaria
  // outro nome ou outro agente (volta quando ele é selecionado).
  const posAtual = new Map(dados.agentes.map((a) => [a.id, pos(a)]));
  const ocultos = new Set<string>();
  const emCima = new Set<string>();
  {
    type Caixa = { x0: number; y0: number; x1: number; y1: number };
    const bate = (a: Caixa, b: Caixa) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    const nos: (Caixa & { id: string })[] = dados.agentes.map((a) => {
      const p = posAtual.get(a.id)!;
      const r = a.status === "em_breve" ? raio * 0.78 : raio;
      return { id: a.id, x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r };
    });
    const centro: Caixa = { x0: cx - raioCentro, y0: cy - raioCentro, x1: cx + raioCentro, y1: cy + raioCentro };
    const postos: Caixa[] = [];
    const ordem = [...dados.agentes].sort((a, b) => Number(a.status === "em_breve") - Number(b.status === "em_breve"));
    for (const a of ordem) {
      const p = posAtual.get(a.id)!;
      const r = a.status === "em_breve" ? raio * 0.78 : raio;
      const texto = a.curto ?? a.nome;
      const w = texto.length * fonte * 0.56;
      const x = xRotulo(p.x, texto);
      const alt = fonte * (a.status === "em_breve" ? 2.2 : 1.3) + 2;
      const livre = (c: Caixa) =>
        !postos.some((o) => bate(o, c)) && !bate(centro, c) && !nos.some((n) => n.id !== a.id && bate(n, c));
      const abaixo: Caixa = { x0: x - w / 2, y0: p.y + r + 4, x1: x + w / 2, y1: p.y + r + 4 + alt };
      const acima: Caixa = { x0: x - w / 2, y0: p.y - r - 6 - alt, x1: x + w / 2, y1: p.y - r - 6 };
      if (livre(abaixo)) postos.push(abaixo);
      else if (livre(acima)) {
        postos.push(acima);
        emCima.add(a.id);
      } else if (a.status === "em_breve" && a.id !== sel) ocultos.add(a.id);
      else postos.push(abaixo);
    }
  }

  const agenteSel = dados.agentes.find((a) => a.id === sel) ?? null;
  const emFoco = agenteSel ?? dados.agentes.find((a) => a.status === "trabalhando") ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="relative overflow-hidden rounded-2xl lg:col-span-2" style={{ background: "radial-gradient(120% 90% at 50% 45%, #1b2a6b 0%, #121a45 45%, #070b22 100%)" }}>
        <style>{`
          @keyframes ag-pulso { 0% { transform: scale(1); opacity: .75 } 100% { transform: scale(1.9); opacity: 0 } }
          @keyframes ag-fluxo { to { stroke-dashoffset: -32 } }
          .ag-pulso { animation: ag-pulso 2.2s ease-out infinite; transform-box: fill-box; transform-origin: center }
          .ag-fluxo { animation: ag-fluxo 1.1s linear infinite }
          .ag-no { cursor: pointer; outline: none }
          .ag-no:focus-visible .ag-anel { stroke: #fff; stroke-width: 3 }
          @media (prefers-reduced-motion: reduce) { .ag-pulso, .ag-fluxo { animation: none } }
        `}</style>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="group" aria-label="Equipe de agentes">
          <defs>
            <pattern id="ag-pontos" width="8" height="8" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1.35" fill="#fff" />
            </pattern>
            <radialGradient id="ag-esfera" cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#2b2f55" />
              <stop offset="100%" stopColor="#080918" />
            </radialGradient>
            <radialGradient id="ag-fade" cx="45%" cy="40%" r="60%">
              <stop offset="0%" stopColor="#fff" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0.15" />
            </radialGradient>
            <mask id="ag-mascara" maskContentUnits="objectBoundingBox">
              <circle cx="0.5" cy="0.5" r="0.5" fill="url(#ag-fade)" />
            </mask>
            <filter id="ag-blur" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="16" />
            </filter>
          </defs>

          {/* Órbitas */}
          {([1, 2, 3] as const).map((o) => (
            <ellipse key={o} cx={cx} cy={cy} rx={orbitas[o][0]} ry={orbitas[o][1]} fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth={celular ? 2.4 : 1.4} strokeDasharray="2 7" />
          ))}

          {/* Fluxo do orquestrador até quem está trabalhando */}
          {dados.agentes
            .filter((a) => a.status === "trabalhando")
            .map((a) => {
              const p = pos(a);
              return <line key={`l-${a.id}`} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke={a.cor} strokeWidth={celular ? 4 : 2.5} strokeDasharray="10 6" strokeLinecap="round" className="ag-fluxo" opacity="0.9" />;
            })}

          {/* Orquestrador */}
          <g
            className="ag-no"
            tabIndex={0}
            role="button"
            aria-label="Orquestrador: resumo da equipe"
            onClick={() => setSel(null)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(null)}
          >
            <circle cx={cx} cy={cy} r={raioCentro * 1.6} fill="#3b82f6" opacity="0.3" filter="url(#ag-blur)" />
            <circle cx={cx} cy={cy} r={raioCentro * 1.28} fill="none" stroke="#93c5fd" strokeOpacity="0.35" strokeWidth="1.5" />
            <circle cx={cx} cy={cy} r={raioCentro} fill="url(#ag-esfera)" />
            <circle cx={cx} cy={cy} r={raioCentro} fill="url(#ag-pontos)" mask="url(#ag-mascara)" opacity="0.55" />
            <circle className="ag-anel" cx={cx} cy={cy} r={raioCentro} fill="none" stroke="#93c5fd" strokeOpacity="0.5" strokeWidth="1.5" />
            <text x={cx} y={cy + fonte * 0.35} textAnchor="middle" fill="#fff" fontSize={fonte * 0.82} letterSpacing="2.5" fontWeight="700" style={{ paintOrder: "stroke" }} stroke="#0b1030" strokeWidth="4">
              ORQUESTRADOR
            </text>
          </g>

          {/* Agentes */}
          {dados.agentes.map((a) => {
            const p = posAtual.get(a.id)!;
            const breve = a.status === "em_breve";
            const semNome = ocultos.has(a.id);
            const ativo = a.id === sel;
            const r = breve ? raio * 0.78 : raio;
            return (
              <g
                key={a.id}
                className="ag-no"
                tabIndex={0}
                role="button"
                aria-label={`${a.nome}: ${ROTULO_STATUS[a.status]}`}
                aria-pressed={ativo}
                opacity={breve ? 0.42 : 1}
                onClick={() => setSel(a.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(a.id)}
              >
                <circle cx={p.x} cy={p.y} r={r * 2} fill={a.cor} opacity={ativo ? 0.75 : 0.45} filter="url(#ag-blur)" />
                {a.status === "trabalhando" && (
                  <circle cx={p.x} cy={p.y} r={r} fill="none" stroke={a.cor} strokeWidth="2" className="ag-pulso" />
                )}
                <circle cx={p.x} cy={p.y} r={r} fill="url(#ag-esfera)" />
                <circle cx={p.x} cy={p.y} r={r} fill="url(#ag-pontos)" mask="url(#ag-mascara)" opacity="0.85" />
                <circle className="ag-anel" cx={p.x} cy={p.y} r={r} fill="none" stroke={ativo ? "#fff" : a.cor} strokeOpacity={ativo ? 0.95 : 0.55} strokeWidth={ativo ? 2.5 : 1.4} />
                {(a.status === "atencao" || a.status === "trabalhando") && (
                  <circle cx={p.x + r * 0.72} cy={p.y - r * 0.72} r={celular ? 8 : 5.5} fill={COR_STATUS[a.status]} stroke="#0b1030" strokeWidth="2" />
                )}
                {!semNome && (
                <text x={xRotulo(p.x, a.curto ?? a.nome)} y={emCima.has(a.id) ? p.y - r - 8 - (breve ? fonte * 1.05 : 0) : p.y + r + fonte + 6} textAnchor="middle" fill="#e2e8f0" fontSize={fonte} fontWeight={ativo ? 700 : 500} style={{ paintOrder: "stroke" }} stroke="#0b1030" strokeWidth="3">
                  {a.curto ?? a.nome}
                </text>
                )}
                {breve && !semNome && (
                  <text x={xRotulo(p.x, a.curto ?? a.nome)} y={emCima.has(a.id) ? p.y - r - 8 : p.y + r + fonte * 2 + 8} textAnchor="middle" fill="#cbd5e1" fontSize={fonte * 0.75}>
                    em breve
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Faixa "o que está fazendo agora" */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex flex-col items-center gap-1 px-3 text-center">
          <div className="max-w-full rounded-2xl border border-white/20 bg-black/55 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-white sm:rounded-full sm:text-sm">
            <span className="mr-2 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: emFoco ? COR_STATUS[emFoco.status] : "#94A3B8" }} />
            {emFoco ? `${emFoco.nome}: ${emFoco.agora}` : `${dados.orquestrador.ativos} agentes ativos`}
          </div>
          <p className="text-[11px] text-white/70">Clique num agente para ver o que ele está fazendo agora.</p>
        </div>
      </div>

      {/* Painel */}
      <aside className="card space-y-4 p-5" aria-live="polite">
        {agenteSel ? (
          <PainelAgente a={agenteSel} />
        ) : (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold">Orquestrador</h2>
              <p className="text-sm text-text-secondary">
                O CRM coordena a equipe: guarda tudo o que cada agente faz e manda para você só o que precisa de decisão.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Numero rotulo="Agentes ativos" valor={String(dados.orquestrador.ativos)} />
              <Numero rotulo="Trabalhando agora" valor={String(dados.orquestrador.trabalhando)} />
            </div>
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="font-semibold text-text-primary">Esperando você</p>
              <p className="text-text-secondary">
                {dados.orquestrador.resumo.length ? dados.orquestrador.resumo.join(" · ") : "Nada pendente."}
              </p>
            </div>
            <ul className="space-y-1">
              {dados.agentes.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setSel(a.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-elevated">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: a.status === "em_breve" ? "#64748B" : a.cor }} />
                    <span className={`flex-1 ${a.status === "em_breve" ? "text-text-muted" : "text-text-primary"}`}>{a.nome}</span>
                    <span className="text-xs" style={{ color: COR_STATUS[a.status] }}>
                      {ROTULO_STATUS[a.status]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-text-muted">Atualizado em {quando(dados.atualizadoEm)}. A tela se atualiza sozinha.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-xs text-text-muted">{rotulo}</p>
      <p className="text-xl font-bold text-text-primary">{valor}</p>
    </div>
  );
}

function PainelAgente({ a }: { a: Agente }) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: a.cor, boxShadow: `0 0 12px ${a.cor}` }} />
        <div>
          <h2 className="text-lg font-bold leading-tight">{a.nome}</h2>
          <p className="text-sm text-text-secondary">{a.papel}</p>
        </div>
      </div>
      <div className="rounded-lg border border-border p-3">
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COR_STATUS[a.status] }}>
          {ROTULO_STATUS[a.status]}
        </p>
        <p className="mt-1 text-sm text-text-primary">{a.agora}</p>
      </div>
      {a.numeros.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {a.numeros.map((x) => (
            <Numero key={x.rotulo} rotulo={x.rotulo} valor={x.valor} />
          ))}
        </div>
      )}
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="text-text-muted">Baseado em</dt>
          <dd className="text-text-primary">{a.baseadoEm}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Onde roda</dt>
          <dd className="text-text-primary">{a.onde}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Quando</dt>
          <dd className="text-text-primary">{a.quando}</dd>
        </div>
        {a.proximaEm && (
          <div>
            <dt className="text-text-muted">Próxima execução</dt>
            <dd className="text-text-primary">{quando(a.proximaEm, true)}</dd>
          </div>
        )}
        {a.status !== "em_breve" && (
          <div>
            <dt className="text-text-muted">Última atividade</dt>
            <dd className="text-text-primary">{a.ultima ? `${a.ultima.texto} · ${quando(a.ultima.em)}` : "Ainda não rodou"}</dd>
          </div>
        )}
      </dl>
      <p className="text-sm text-text-secondary">{a.descricao}</p>
      {a.link && (
        <Link href={a.link} className="btn-secondary inline-block">
          Abrir
        </Link>
      )}
    </div>
  );
}
