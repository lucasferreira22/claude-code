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

  // Painel lateral: dá para esconder (só em telas largas) para a cena ocupar tudo.
  const [painelOculto, setPainelOculto] = useState(false);
  useEffect(() => {
    try {
      setPainelOculto(localStorage.getItem("agentes-painel-oculto") === "1");
    } catch {}
  }, []);
  const alternarPainel = () =>
    setPainelOculto((v) => {
      try {
        localStorage.setItem("agentes-painel-oculto", v ? "0" : "1");
      } catch {}
      return !v;
    });
  const amplo = painelOculto && largura >= 1024;

  // Atualiza sozinho: mais rápido enquanto algum agente trabalha.
  const trabalhando = dados.agentes.some((a) => a.status === "trabalhando");
  useEffect(() => {
    const id = setInterval(() => router.refresh(), trabalhando ? 30_000 : 90_000);
    return () => clearInterval(id);
  }, [router, trabalhando]);

  const W = 1000;
  const H = celular ? 1400 : 820;
  const cx = W / 2;
  const cy = celular ? 600 : 400;
  // Com o painel escondido a cena fica mais larga: abre espaço dos dois lados.
  const X0 = amplo ? -150 : 0;
  const X1 = amplo ? W + 150 : W;
  // Raio de cada órbita (em 3D) e uma leve inclinação própria, para os anéis
  // se cruzarem como num sistema solar.
  const R: Record<1 | 2 | 3, number> = celular ? { 1: 210, 2: 330, 3: 445 } : { 1: 215, 2: 335, 3: 452 };
  const inclinacao: Record<1 | 2 | 3, number> = celular ? { 1: -0.04, 2: 0.03, 3: -0.02 } : { 1: -0.12, 2: 0.08, 3: -0.05 };
  const fonte = celular ? 27 : 17;
  const raio = celular ? 40 : 28;
  const raioCentro = celular ? 108 : 72;
  const F = 1700; // distância da câmera (perspectiva)
  const fase: Record<1 | 2 | 3, number> = { 1: Math.PI / 2, 2: Math.PI / 4, 3: 0 };

  // Câmera: giro (arrastar na horizontal) e elevação (arrastar na vertical).
  const [camera, setCamera] = useState({ giro: 0, elev: celular ? 1.0 : 0.66 });
  useEffect(() => setCamera((c) => ({ ...c, elev: celular ? 1.0 : 0.66 })), [celular]);
  const arraste = useRef<{ x: number; y: number; giro: number; elev: number; moveu: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const escalaTela = () => (svgRef.current ? (X1 - X0) / svgRef.current.getBoundingClientRect().width : 1);

  const posicoes = useMemo(() => {
    const porOrbita = new Map<number, Agente[]>();
    for (const a of dados.agentes) porOrbita.set(a.orbita, [...(porOrbita.get(a.orbita) ?? []), a]);
    return porOrbita;
  }, [dados.agentes]);

  // Ponto da órbita → tela (x, y), profundidade z (positivo = mais longe) e escala.
  const projetar = (o: 1 | 2 | 3, ang: number) => {
    let x = R[o] * Math.cos(ang);
    let y = 0;
    const z = R[o] * Math.sin(ang);
    const rl = inclinacao[o];
    [x, y] = [x * Math.cos(rl) - y * Math.sin(rl), x * Math.sin(rl) + y * Math.cos(rl)];
    const e = camera.elev;
    const y2 = y * Math.cos(e) + z * Math.sin(e);
    const z2 = z * Math.cos(e) - y * Math.sin(e);
    const s = F / (F + z2);
    return { x: cx + x * s, y: cy - y2 * s, z: z2, s };
  };
  const angulo = (a: Agente) => {
    const lista = posicoes.get(a.orbita) ?? [];
    const i = lista.findIndex((x) => x.id === a.id);
    return fase[a.orbita] + (i / lista.length) * Math.PI * 2 + t * 0.026 + camera.giro;
  };
  const pos = (a: Agente) => projetar(a.orbita, angulo(a));
  const raioDe = (a: Agente, s: number) => (a.status === "em_breve" ? raio * 0.78 : raio) * s;
  const zMax = R[3];
  const luz = (z: number) => 0.55 + 0.45 * (1 - (z + zMax) / (2 * zMax)); // frente mais clara

  // Nome sempre dentro da área visível.
  const xRotulo = (x: number, texto: string) => {
    const meio = (texto.length * fonte * 0.56) / 2 + 8;
    return Math.min(X1 - meio, Math.max(X0 + meio, x));
  };

  // Nomes: os ativos sempre aparecem (abaixo ou acima do agente); o de um
  // "em breve" some se cruzaria outro nome ou agente (volta ao selecionar).
  const posAtual = new Map(dados.agentes.map((a) => [a.id, pos(a)]));
  const ocultos = new Set<string>();
  type Lugar = { x: number; y: number; ancora: "middle" | "start" | "end" };
  const lugares = new Map<string, Lugar>();
  {
    type Caixa = { x0: number; y0: number; x1: number; y1: number };
    const bate = (a: Caixa, b: Caixa) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    const nos: (Caixa & { id: string })[] = dados.agentes.map((a) => {
      const p = posAtual.get(a.id)!;
      const r = raioDe(a, p.s);
      return { id: a.id, x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r };
    });
    const centro: Caixa = { x0: cx - raioCentro, y0: cy - raioCentro, x1: cx + raioCentro, y1: cy + raioCentro };
    const postos: Caixa[] = [];
    // Ativos primeiro (os da frente antes), depois os "em breve".
    const ordem = [...dados.agentes].sort(
      (a, b) => Number(a.status === "em_breve") - Number(b.status === "em_breve") || posAtual.get(a.id)!.z - posAtual.get(b.id)!.z
    );
    for (const a of ordem) {
      const p = posAtual.get(a.id)!;
      const r = raioDe(a, p.s);
      const texto = a.curto ?? a.nome;
      const w = texto.length * fonte * 0.56;
      const alt = fonte * (a.status === "em_breve" ? 2.2 : 1.3) + 2;
      const livre = (c: Caixa) =>
        c.x0 >= X0 + 4 && c.x1 <= X1 - 4 && c.y0 >= 4 && !postos.some((o) => bate(o, c)) && !bate(centro, c) && !nos.some((n) => n.id !== a.id && bate(n, c));
      const xm = xRotulo(p.x, texto);
      const opcoes: { caixa: Caixa; lugar: Lugar }[] = [
        { caixa: { x0: xm - w / 2, y0: p.y + r + 4, x1: xm + w / 2, y1: p.y + r + 4 + alt }, lugar: { x: xm, y: p.y + r + fonte + 2, ancora: "middle" } },
        { caixa: { x0: xm - w / 2, y0: p.y - r - 6 - alt, x1: xm + w / 2, y1: p.y - r - 6 }, lugar: { x: xm, y: p.y - r - 6 - alt + fonte, ancora: "middle" } },
        { caixa: { x0: p.x + r + 6, y0: p.y - alt / 2, x1: p.x + r + 6 + w, y1: p.y + alt / 2 }, lugar: { x: p.x + r + 6, y: p.y - alt / 2 + fonte * 0.9, ancora: "start" } },
        { caixa: { x0: p.x - r - 6 - w, y0: p.y - alt / 2, x1: p.x - r - 6, y1: p.y + alt / 2 }, lugar: { x: p.x - r - 6, y: p.y - alt / 2 + fonte * 0.9, ancora: "end" } },
      ];
      // No celular, nome de "em breve" só aparece quando selecionado.
      if (celular && a.status === "em_breve" && a.id !== sel) {
        ocultos.add(a.id);
        continue;
      }
      const ok = opcoes.find((o) => livre(o.caixa));
      if (ok) {
        postos.push(ok.caixa);
        lugares.set(a.id, ok.lugar);
      } else if (a.status === "em_breve" && a.id !== sel) ocultos.add(a.id);
      else {
        // Sem lugar livre: a posição que menos cobre outros nomes.
        const area = (c: Caixa) =>
          postos.reduce((t, o) => t + Math.max(0, Math.min(c.x1, o.x1) - Math.max(c.x0, o.x0)) * Math.max(0, Math.min(c.y1, o.y1) - Math.max(c.y0, o.y0)), 0);
        const melhor = opcoes.filter((o) => o.caixa.x0 >= X0 && o.caixa.x1 <= X1).sort((x, y) => area(x.caixa) - area(y.caixa))[0] ?? opcoes[0];
        postos.push(melhor.caixa);
        lugares.set(a.id, melhor.lugar);
      }
    }
  }

  // Anéis: metade de trás (atrás do Orquestrador) e metade da frente.
  const aneis = ([1, 2, 3] as const).map((o) => {
    let tras = "";
    let frente = "";
    let antes: ReturnType<typeof projetar> | null = null;
    for (let k = 0; k <= 120; k++) {
      const q = projetar(o, (k / 120) * Math.PI * 2);
      if (antes) {
        const seg = `M${antes.x.toFixed(1)} ${antes.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
        if ((antes.z + q.z) / 2 > 0) tras += seg;
        else frente += seg;
      }
      antes = q;
    }
    return { o, tras, frente };
  });

  const agenteSel = dados.agentes.find((a) => a.id === sel) ?? null;
  const emFoco = agenteSel ?? dados.agentes.find((a) => a.status === "trabalhando") ?? null;
  const porProfundidade = [...dados.agentes].sort((a, b) => posAtual.get(b.id)!.z - posAtual.get(a.id)!.z);
  const atras = porProfundidade.filter((a) => posAtual.get(a.id)!.z > 0);
  const frente = porProfundidade.filter((a) => posAtual.get(a.id)!.z <= 0);

  // Função (não componente) para o React não recriar os nós a cada quadro.
  const renderNo = (a: Agente) => {
    const p = posAtual.get(a.id)!;
    const breve = a.status === "em_breve";
    const ativo = a.id === sel;
    const r = raioDe(a, p.s);
    const l = luz(p.z);
    return (
      <g
        key={a.id}
        className="ag-no"
        tabIndex={0}
        role="button"
        aria-label={`${a.nome}: ${ROTULO_STATUS[a.status]}`}
        aria-pressed={ativo}
        opacity={(breve ? 0.5 : 1) * l}
        onClick={() => !arraste.current?.moveu && setSel(a.id)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(a.id)}
      >
        {a.status === "trabalhando" && (
          <line x1={cx} y1={cy} x2={p.x} y2={p.y} stroke={a.cor} strokeWidth={(celular ? 4 : 2.5) * p.s} strokeDasharray="10 6" strokeLinecap="round" className="ag-fluxo" opacity="0.9" />
        )}
        <circle cx={p.x} cy={p.y} r={r * 2.1} fill={a.cor} opacity={ativo ? 0.8 : 0.5} filter="url(#ag-blur)" />
        {a.status === "trabalhando" && <circle cx={p.x} cy={p.y} r={r} fill="none" stroke={a.cor} strokeWidth="2" className="ag-pulso" />}
        <circle cx={p.x} cy={p.y} r={r} fill="url(#ag-esfera)" />
        <circle cx={p.x} cy={p.y} r={r} fill="url(#ag-pontos)" mask="url(#ag-mascara)" opacity="0.8" />
        <circle cx={p.x} cy={p.y} r={r} fill="url(#ag-sombra)" />
        <ellipse cx={p.x - r * 0.32} cy={p.y - r * 0.38} rx={r * 0.42} ry={r * 0.28} fill="url(#ag-reflexo)" />
        <circle className="ag-anel" cx={p.x} cy={p.y} r={r} fill="none" stroke={ativo ? "#fff" : a.cor} strokeOpacity={ativo ? 0.95 : 0.6} strokeWidth={ativo ? 2.5 : 1.4} />
        {(a.status === "atencao" || a.status === "trabalhando") && (
          <circle cx={p.x + r * 0.72} cy={p.y - r * 0.72} r={(celular ? 8 : 5.5) * p.s} fill={COR_STATUS[a.status]} stroke="#0b1030" strokeWidth="2" />
        )}
      </g>
    );
  };

  return (
    <div className={`grid gap-4 ${amplo ? "" : "lg:grid-cols-3"}`}>
      <div className={`relative overflow-hidden rounded-2xl ${amplo ? "" : "lg:col-span-2"}`} style={{ background: "radial-gradient(120% 90% at 50% 45%, #1b2a6b 0%, #121a45 45%, #070b22 100%)" }}>
        <style>{`
          @keyframes ag-pulso { 0% { transform: scale(1); opacity: .75 } 100% { transform: scale(1.9); opacity: 0 } }
          @keyframes ag-fluxo { to { stroke-dashoffset: -32 } }
          .ag-pulso { animation: ag-pulso 2.2s ease-out infinite; transform-box: fill-box; transform-origin: center }
          .ag-fluxo { animation: ag-fluxo 1.1s linear infinite }
          .ag-no { cursor: pointer; outline: none }
          .ag-no:focus-visible .ag-anel { stroke: #fff; stroke-width: 3 }
          .ag-cena { touch-action: pan-y; cursor: grab }
          .ag-cena:active { cursor: grabbing }
          @media (prefers-reduced-motion: reduce) { .ag-pulso, .ag-fluxo { animation: none } }
        `}</style>
        <svg
          ref={svgRef}
          viewBox={`${X0} 0 ${X1 - X0} ${H}`}
          className="ag-cena block h-auto w-full select-none"
          role="group"
          aria-label="Equipe de agentes"
          onPointerDown={(e) => {
            arraste.current = { x: e.clientX, y: e.clientY, giro: camera.giro, elev: camera.elev, moveu: false };
          }}
          onPointerMove={(e) => {
            const d = arraste.current;
            if (!d) return;
            const k = escalaTela();
            const dx = (e.clientX - d.x) * k;
            const dy = (e.clientY - d.y) * k;
            if (!d.moveu && Math.hypot(dx, dy) < 6) return;
            d.moveu = true;
            setCamera({ giro: d.giro + dx / 260, elev: Math.min(1.4, Math.max(0.3, d.elev + dy / 400)) });
          }}
          onPointerUp={() => setTimeout(() => (arraste.current = null), 0)}
          onPointerLeave={() => (arraste.current = null)}
        >
          <defs>
            <pattern id="ag-pontos" width="8" height="8" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1.35" fill="#fff" />
            </pattern>
            <radialGradient id="ag-esfera" cx="38%" cy="32%" r="75%">
              <stop offset="0%" stopColor="#3a4078" />
              <stop offset="55%" stopColor="#141633" />
              <stop offset="100%" stopColor="#05060f" />
            </radialGradient>
            <radialGradient id="ag-sombra" cx="35%" cy="30%" r="80%">
              <stop offset="55%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000" stopOpacity="0.65" />
            </radialGradient>
            <radialGradient id="ag-reflexo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fff" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="ag-fade" cx="40%" cy="35%" r="60%">
              <stop offset="0%" stopColor="#fff" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0.1" />
            </radialGradient>
            <mask id="ag-mascara" maskContentUnits="objectBoundingBox">
              <circle cx="0.5" cy="0.5" r="0.5" fill="url(#ag-fade)" />
            </mask>
            <filter id="ag-blur" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="16" />
            </filter>
          </defs>

          {/* Fundo: metade de trás dos anéis e agentes atrás do Orquestrador */}
          {aneis.map((a) => (
            <path key={`t-${a.o}`} d={a.tras} fill="none" stroke="#fff" strokeOpacity="0.16" strokeWidth={celular ? 2 : 1.2} strokeDasharray="2 7" />
          ))}
          {atras.map(renderNo)}

          {/* Orquestrador */}
          <g
            className="ag-no"
            tabIndex={0}
            role="button"
            aria-label="Orquestrador: resumo da equipe"
            onClick={() => !arraste.current?.moveu && setSel(null)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(null)}
          >
            <circle cx={cx} cy={cy} r={raioCentro * 1.7} fill="#3b82f6" opacity="0.32" filter="url(#ag-blur)" />
            <circle cx={cx} cy={cy} r={raioCentro} fill="url(#ag-esfera)" />
            <circle cx={cx} cy={cy} r={raioCentro} fill="url(#ag-pontos)" mask="url(#ag-mascara)" opacity="0.5" />
            <circle cx={cx} cy={cy} r={raioCentro} fill="url(#ag-sombra)" />
            <ellipse cx={cx - raioCentro * 0.3} cy={cy - raioCentro * 0.38} rx={raioCentro * 0.42} ry={raioCentro * 0.26} fill="url(#ag-reflexo)" />
            <circle className="ag-anel" cx={cx} cy={cy} r={raioCentro} fill="none" stroke="#93c5fd" strokeOpacity="0.5" strokeWidth="1.5" />
            {/* Anel equatorial, inclinado com a câmera */}
            <ellipse cx={cx} cy={cy} rx={raioCentro * 1.32} ry={raioCentro * 1.32 * Math.sin(camera.elev)} fill="none" stroke="#93c5fd" strokeOpacity="0.4" strokeWidth="1.5" />
            <text x={cx} y={cy + fonte * 0.35} textAnchor="middle" fill="#fff" fontSize={fonte * 0.82} letterSpacing="2.5" fontWeight="700" style={{ paintOrder: "stroke" }} stroke="#0b1030" strokeWidth="4">
              ORQUESTRADOR
            </text>
          </g>

          {/* Frente: metade da frente dos anéis e agentes à frente */}
          {aneis.map((a) => (
            <path key={`f-${a.o}`} d={a.frente} fill="none" stroke="#fff" strokeOpacity="0.34" strokeWidth={celular ? 2.6 : 1.6} strokeDasharray="2 7" />
          ))}
          {frente.map(renderNo)}

          {/* Nomes por cima de tudo, para nunca ficarem escondidos */}
          <g aria-hidden="true" pointerEvents="none">
            {dados.agentes
              .filter((a) => lugares.has(a.id) && !ocultos.has(a.id))
              .map((a) => {
                const l = lugares.get(a.id)!;
                const breve = a.status === "em_breve";
                const z = posAtual.get(a.id)!.z;
                return (
                  <g key={`n-${a.id}`} opacity={(breve ? 0.6 : 1) * (0.7 + 0.3 * luz(z))}>
                    <text x={l.x} y={l.y} textAnchor={l.ancora} fill="#e2e8f0" fontSize={fonte} fontWeight={a.id === sel ? 700 : 500} style={{ paintOrder: "stroke" }} stroke="#0b1030" strokeWidth="3.5">
                      {a.curto ?? a.nome}
                    </text>
                    {breve && (
                      <text x={l.ancora === "middle" ? l.x : l.ancora === "start" ? l.x : l.x} y={l.y + fonte * 0.95} textAnchor={l.ancora} fill="#cbd5e1" fontSize={fonte * 0.72}>
                        em breve
                      </text>
                    )}
                  </g>
                );
              })}
          </g>
        </svg>

        <button
          type="button"
          onClick={alternarPainel}
          aria-pressed={amplo}
          title={amplo ? "Mostrar o painel ao lado" : "Esconder o painel e ampliar a cena"}
          className="absolute right-3 top-3 hidden items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-black/65 lg:inline-flex"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {amplo ? (
              <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
            ) : (
              <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
            )}
          </svg>
          {amplo ? "Mostrar painel" : "Ampliar cena"}
        </button>

        {/* Faixa "o que está fazendo agora" */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex flex-col items-center gap-1 px-3 text-center">
          <div className="max-w-full rounded-2xl border border-white/20 bg-black/55 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-white sm:rounded-full sm:text-sm">
            <span className="mr-2 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: emFoco ? COR_STATUS[emFoco.status] : "#94A3B8" }} />
            {emFoco ? `${emFoco.nome}: ${emFoco.agora}` : `${dados.orquestrador.ativos} agentes ativos`}
          </div>
          <p className="text-[11px] text-white/70">Clique num agente para ver o que ele está fazendo agora · arraste para girar e inclinar.</p>
        </div>
      </div>

      {/* Painel */}
      <aside className={`card space-y-4 p-5 ${amplo ? "hidden" : ""}`} aria-live="polite">
        {agenteSel ? (
          <PainelAgente a={agenteSel} />
        ) : (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold">Orquestrador</h2>
              <p className="text-sm text-text-secondary">
                O CRM coordena a equipe: guarda tudo o que cada agente faz e manda para você só o que precisa de decisão.
              </p>
              <Link href="/gestor-ia/orquestrador" className="mt-1 inline-block text-sm font-medium text-accent-primary hover:underline">
                Conversar com ele no WhatsApp →
              </Link>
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
