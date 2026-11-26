/** Funções puras de detecção de eventos e pareamento A/V (testáveis sem mídia). */

export interface Series {
  /** tempo (s) de cada ponto */
  t: number[];
  /** valor (luminância 0..255 ou RMS 0..1) */
  v: number[];
}

/**
 * Detecta inícios de evento: cruzamento ascendente do limiar, com período refratário.
 * Limiar = mín + frac·(máx − mín).
 */
export function detectOnsets(series: Series, frac = 0.5, refractoryS = 0.5, minRange = 0): number[] {
  const { t, v } = series;
  if (v.length < 2) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const x of v) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  if (max - min <= minRange) return [];
  const thr = min + frac * (max - min);
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < v.length; i++) {
    if (v[i - 1]! < thr && v[i]! >= thr && t[i]! - last >= refractoryS) {
      out.push(t[i]!);
      last = t[i]!;
    }
  }
  return out;
}

export interface Pair {
  videoS: number;
  audioS: number;
  /** áudio − vídeo, em ms (positivo = áudio atrasado) */
  offsetMs: number;
}

export interface SyncSummary {
  pairs: Pair[];
  unmatchedVideo: number;
  unmatchedAudio: number;
  firstMs: number;
  lastMs: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  /** variação total do offset (máx − mín): o que importa para drift/pausas */
  spreadMs: number;
  /** inclinação da regressão linear do offset (ms por minuto) */
  driftMsPerMin: number;
}

export function pairOnsets(video: number[], audio: number[], maxGapS = 0.5): SyncSummary {
  const pairs: Pair[] = [];
  const used = new Set<number>();
  for (const v of video) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < audio.length; i++) {
      if (used.has(i)) continue;
      const d = Math.abs(audio[i]! - v);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0 && bestD <= maxGapS) {
      used.add(best);
      pairs.push({ videoS: v, audioS: audio[best]!, offsetMs: (audio[best]! - v) * 1000 });
    }
  }
  const offs = pairs.map((p) => p.offsetMs);
  const n = offs.length;
  const mean = n ? offs.reduce((a, b) => a + b, 0) / n : 0;
  let slope = 0;
  if (n >= 2) {
    const xs = pairs.map((p) => p.videoS / 60);
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i]! - mx) * (offs[i]! - mean);
      den += (xs[i]! - mx) ** 2;
    }
    slope = den ? num / den : 0;
  }
  return {
    pairs,
    unmatchedVideo: video.length - n,
    unmatchedAudio: audio.length - n,
    firstMs: offs[0] ?? 0,
    lastMs: offs[n - 1] ?? 0,
    meanMs: mean,
    minMs: n ? Math.min(...offs) : 0,
    maxMs: n ? Math.max(...offs) : 0,
    spreadMs: n ? Math.max(...offs) - Math.min(...offs) : 0,
    driftMsPerMin: slope,
  };
}
