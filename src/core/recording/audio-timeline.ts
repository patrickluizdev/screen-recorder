/**
 * Gera timestamps contínuos e sample-accurate para os blocos de áudio.
 *
 * - Dentro de um trecho contínuo, ts = âncora + amostras/sampleRate (sem jitter de chegada).
 * - Após start/resume (`invalidate()`), a âncora é recalculada a partir do relógio da gravação,
 *   nunca antes do fim do último bloco (sem sobreposição).
 * - Se o relógio do áudio divergir do relógio da gravação além do limite, re-ancora (resync).
 */
export class AudioTimeline {
  private anchorUs: number | null = null;
  private samplesSinceAnchor = 0;
  private sampleRate = 0;
  private lastEndUs = 0;

  resyncs = 0;
  driftUs = 0;
  maxAbsDriftUs = 0;

  constructor(private readonly resyncThresholdUs = 80_000) {}

  /** Chamar no start e em cada resume. */
  invalidate(): void {
    this.anchorUs = null;
  }

  /**
   * @param numFrames amostras (por canal) no bloco
   * @param sampleRate taxa do bloco
   * @param arrivalElapsedUs tempo da gravação no instante em que o bloco chegou
   * @returns timestamp (µs) de início do bloco
   */
  next(numFrames: number, sampleRate: number, arrivalElapsedUs: number): number {
    const durUs = (numFrames * 1e6) / sampleRate;

    if (this.anchorUs === null || sampleRate !== this.sampleRate) {
      this.reanchor(arrivalElapsedUs, durUs, sampleRate);
    }

    let ts = this.anchorUs! + (this.samplesSinceAnchor * 1e6) / this.sampleRate;
    const drift = ts + durUs - arrivalElapsedUs;
    if (Math.abs(drift) > this.resyncThresholdUs) {
      this.resyncs++;
      this.reanchor(arrivalElapsedUs, durUs, sampleRate);
      ts = this.anchorUs!;
    }

    this.driftUs = ts + durUs - arrivalElapsedUs;
    this.maxAbsDriftUs = Math.max(this.maxAbsDriftUs, Math.abs(this.driftUs));
    this.samplesSinceAnchor += numFrames;
    this.lastEndUs = ts + durUs;
    return ts;
  }

  private reanchor(arrivalElapsedUs: number, durUs: number, sampleRate: number): void {
    this.anchorUs = Math.max(arrivalElapsedUs - durUs, this.lastEndUs, 0);
    this.samplesSinceAnchor = 0;
    this.sampleRate = sampleRate;
  }
}

/** Garante timestamps de vídeo estritamente crescentes. */
export class MonotonicTimestamps {
  private last = -Infinity;
  constructor(private readonly minStepUs = 1_000) {}
  next(us: number): number {
    const ts = Math.max(us, this.last + this.minStepUs);
    this.last = ts;
    return ts;
  }
}
