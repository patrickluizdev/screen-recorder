import { describe, expect, it } from 'vitest';
import { detectOnsets, pairOnsets } from './onsets';

function pulses(starts: number[], step: number, total: number, width = 0.1) {
  const t: number[] = [];
  const v: number[] = [];
  for (let x = 0; x < total; x += step) {
    t.push(x);
    v.push(starts.some((s) => x >= s && x < s + width) ? 1 : 0);
  }
  return { t, v };
}

describe('detectOnsets', () => {
  it('encontra os inícios dos pulsos', () => {
    const on = detectOnsets(pulses([1, 3, 5], 0.01, 6));
    expect(on.length).toBe(3);
    on.forEach((o, i) => expect(o).toBeCloseTo([1, 3, 5][i]!, 1));
  });

  it('respeita o período refratário', () => {
    const on = detectOnsets(pulses([1, 1.2, 3], 0.01, 4, 0.05), 0.5, 0.5);
    expect(on.length).toBe(2);
  });

  it('sinal constante não gera eventos', () => {
    expect(detectOnsets({ t: [0, 1, 2], v: [5, 5, 5] })).toEqual([]);
  });
});

describe('pairOnsets', () => {
  it('calcula offset e drift', () => {
    const video = [2, 4, 6, 8, 62];
    const audio = [2.05, 4.05, 6.05, 8.05, 62.065];
    const s = pairOnsets(video, audio);
    expect(s.pairs.length).toBe(5);
    expect(s.firstMs).toBeCloseTo(50, 3);
    expect(s.lastMs).toBeCloseTo(65, 3);
    expect(s.spreadMs).toBeCloseTo(15, 3);
    expect(s.driftMsPerMin).toBeGreaterThan(0);
  });

  it('ignora eventos sem par próximo', () => {
    const s = pairOnsets([1, 10], [1.02, 5]);
    expect(s.pairs.length).toBe(1);
    expect(s.unmatchedVideo).toBe(1);
    expect(s.unmatchedAudio).toBe(1);
  });
});
