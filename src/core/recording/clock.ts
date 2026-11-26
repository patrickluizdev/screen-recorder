/**
 * Relógio único da gravação (microssegundos).
 *
 * Tempo de saída = tempo decorrido desde o start − tempo total pausado.
 * Áudio e vídeo usam este mesmo relógio, então pausas não criam buracos
 * nem dessincronizam as faixas.
 */
export type ClockState = 'idle' | 'recording' | 'paused' | 'stopped';

export class RecordingClock {
  private startUs = 0;
  private pausedTotalUs = 0;
  private pausedAtUs = 0;
  private _state: ClockState = 'idle';

  constructor(private readonly nowUs: () => number) {}

  get state(): ClockState {
    return this._state;
  }

  start(): void {
    if (this._state !== 'idle') throw new Error(`start() inválido no estado ${this._state}`);
    this.startUs = this.nowUs();
    this._state = 'recording';
  }

  pause(): void {
    if (this._state !== 'recording') return;
    this.pausedAtUs = this.nowUs();
    this._state = 'paused';
  }

  resume(): void {
    if (this._state !== 'paused') return;
    this.pausedTotalUs += this.nowUs() - this.pausedAtUs;
    this._state = 'recording';
  }

  stop(): void {
    if (this._state === 'paused') this.resume();
    if (this._state === 'recording') this.pausedAtUs = this.nowUs();
    this._state = 'stopped';
  }

  /** Tempo de saída correspondente ao instante `atUs` (default: agora). */
  elapsedUs(atUs: number = this.nowUs()): number {
    if (this._state === 'idle') return 0;
    // Pausado/parado: o relógio fica congelado no instante da pausa.
    const t = this._state === 'recording' ? atUs : Math.min(atUs, this.pausedAtUs);
    return Math.max(0, t - this.startUs - this.pausedTotalUs);
  }
}
