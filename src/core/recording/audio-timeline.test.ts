import { describe, expect, it } from 'vitest';
import { AudioTimeline, MonotonicTimestamps } from './audio-timeline';

const SR = 48_000;
const BLOCK = 480; // 10 ms
const BLOCK_US = 10_000;

describe('AudioTimeline', () => {
  it('produz timestamps contíguos ignorando jitter de chegada', () => {
    const tl = new AudioTimeline();
    const jitter = [0, 3_000, -2_000, 4_000, -1_000];
    const ts: number[] = [];
    for (let i = 0; i < 50; i++) {
      const arrival = (i + 1) * BLOCK_US + jitter[i % jitter.length]!;
      ts.push(tl.next(BLOCK, SR, arrival));
    }
    for (let i = 1; i < ts.length; i++) expect(ts[i]! - ts[i - 1]!).toBeCloseTo(BLOCK_US, 6);
    expect(tl.resyncs).toBe(0);
  });

  it('após resume continua a partir do fim do último bloco, sem sobreposição', () => {
    const tl = new AudioTimeline();
    let last = 0;
    for (let i = 0; i < 10; i++) last = tl.next(BLOCK, SR, (i + 1) * BLOCK_US);
    const endBeforePause = last + BLOCK_US;
    // pausa: relógio congelado; resume com o relógio no mesmo ponto
    tl.invalidate();
    const first = tl.next(BLOCK, SR, endBeforePause + 2_000);
    expect(first).toBeGreaterThanOrEqual(endBeforePause);
    expect(first - endBeforePause).toBeLessThan(BLOCK_US);
  });

  it('re-ancora quando o drift passa do limite', () => {
    const tl = new AudioTimeline(50_000);
    for (let i = 0; i < 10; i++) tl.next(BLOCK, SR, (i + 1) * BLOCK_US);
    // relógio da gravação "pula" 200 ms (ex.: áudio parou de chegar)
    const ts = tl.next(BLOCK, SR, 11 * BLOCK_US + 200_000);
    expect(tl.resyncs).toBe(1);
    expect(ts).toBeCloseTo(11 * BLOCK_US + 200_000 - BLOCK_US, 6);
  });

  it('nunca gera timestamp negativo no início', () => {
    const tl = new AudioTimeline();
    expect(tl.next(BLOCK, SR, 1_000)).toBe(0);
  });
});

describe('MonotonicTimestamps', () => {
  it('força crescimento estrito', () => {
    const m = new MonotonicTimestamps(1_000);
    expect(m.next(10_000)).toBe(10_000);
    expect(m.next(10_000)).toBe(11_000);
    expect(m.next(5_000)).toBe(12_000);
    expect(m.next(50_000)).toBe(50_000);
  });
});
