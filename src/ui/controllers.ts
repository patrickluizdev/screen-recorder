/**
 * Controladores de gravação usados pela UI.
 * - ExtensionController: escolhe a fonte na página e delega ao service worker/offscreen.
 * - WebController: roda o RecorderEngine na própria página (app web, sem extensão).
 */
import { captureDisplay, pickDesktopSource } from '@/core/recording/capture';
import { RecorderEngine } from '@/core/recording/engine';
import type { BgRequest, RecOptions, RecState, RecStats, StatusEvent } from '@/core/recording/protocol';
import { newRecordingId } from '@/core/storage/opfs';

export interface RecorderController {
  readonly kind: 'extension' | 'web';
  start(opts: RecOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  switchSource(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): Promise<{ state: RecState; stats?: RecStats }>;
  onEvent(cb: (ev: StatusEvent) => void): void;
  openClapper(): void;
}

type Listener = (ev: StatusEvent) => void;

function logEvent(level: 'info' | 'warn' | 'error', message: string): StatusEvent {
  return { target: 'status', type: 'log', level, message };
}

// ------------------------------------------------------------------ extensão

export class ExtensionController implements RecorderController {
  readonly kind = 'extension' as const;
  private listeners: Listener[] = [];

  constructor() {
    chrome.runtime.onMessage.addListener((msg: StatusEvent) => {
      if (msg?.target === 'status') this.listeners.forEach((l) => l(msg));
    });
  }

  onEvent(cb: Listener): void {
    this.listeners.push(cb);
  }

  private local(ev: StatusEvent): void {
    this.listeners.forEach((l) => l(ev));
  }

  private async bg(msg: BgRequest): Promise<{ ok: boolean; error?: string } & Record<string, unknown>> {
    const res = await chrome.runtime.sendMessage(msg);
    if (res && !res.ok) this.local(logEvent('error', `${msg.type}: ${res.error}`));
    return res ?? { ok: false };
  }

  async start(opts: RecOptions): Promise<void> {
    const pick = await pickDesktopSource();
    if (!pick) return this.local(logEvent('warn', 'start: cancelado no seletor'));
    await this.bg({ target: 'bg', type: 'start', opts, pick });
  }

  async pause(): Promise<void> {
    await this.bg({ target: 'bg', type: 'pause' });
  }

  async resume(): Promise<void> {
    await this.bg({ target: 'bg', type: 'resume' });
  }

  async switchSource(): Promise<void> {
    const begin = await this.bg({ target: 'bg', type: 'switch-begin' });
    if (!begin.ok) return;
    const pick = await pickDesktopSource();
    if (!pick) this.local(logEvent('warn', 'troca de fonte cancelada no seletor'));
    await this.bg({ target: 'bg', type: 'switch-end', pick });
  }

  async stop(): Promise<void> {
    await this.bg({ target: 'bg', type: 'stop' });
  }

  async getStatus(): Promise<{ state: RecState; stats?: RecStats }> {
    const r = await this.bg({ target: 'bg', type: 'get-status' });
    return { state: (r.state as RecState) ?? 'idle', stats: r.stats as RecStats | undefined };
  }

  openClapper(): void {
    void chrome.tabs.create({ url: chrome.runtime.getURL('/clapper.html') });
  }
}

// ------------------------------------------------------------------ app web

export class WebController implements RecorderController {
  readonly kind = 'web' as const;
  private listeners: Listener[] = [];
  private readonly engine = new RecorderEngine((ev) => this.emit(ev));

  constructor(private readonly clapperUrl: string) {
    // Fechar/recarregar a aba durante a gravação perde o controle da sessão (o arquivo fica recuperável).
    window.addEventListener('beforeunload', (e) => {
      if (this.engine.state !== 'idle') e.preventDefault();
    });
  }

  onEvent(cb: Listener): void {
    this.listeners.push(cb);
  }

  private emit(ev: StatusEvent): void {
    this.listeners.forEach((l) => l(ev));
  }

  private guard(p: Promise<unknown> | unknown, what: string): Promise<void> {
    return Promise.resolve(p).then(
      () => undefined,
      (e) => this.emit(logEvent('error', `${what}: ${e instanceof Error ? e.message : String(e)}`)),
    );
  }

  start(opts: RecOptions): Promise<void> {
    return this.guard(
      (async () => {
        // getDisplayMedia precisa ser a primeira coisa após o clique (ativação do usuário).
        const stream = await captureDisplay();
        if (!stream) return this.emit(logEvent('warn', 'start: cancelado no seletor'));
        await this.engine.start(newRecordingId(), stream, opts);
      })(),
      'start',
    );
  }

  pause(): Promise<void> {
    return this.guard(this.engine.pause(), 'pause');
  }

  resume(): Promise<void> {
    return this.guard(this.engine.resume(), 'resume');
  }

  switchSource(): Promise<void> {
    return this.guard(
      (async () => {
        const wasRecording = this.engine.state === 'recording';
        if (!wasRecording && this.engine.state !== 'paused') throw new Error('nenhuma gravação ativa');
        const capture = captureDisplay(); // chamado já, ainda dentro do gesto do usuário
        this.engine.pause();
        this.emit({ target: 'status', type: 'state', state: 'switching', stats: this.engine.lastStats });
        try {
          const stream = await capture;
          if (stream) this.engine.switchTo(stream);
          else this.emit(logEvent('warn', 'troca de fonte cancelada no seletor'));
        } finally {
          if (wasRecording) this.engine.resume();
          else this.emit({ target: 'status', type: 'state', state: this.engine.state, stats: this.engine.lastStats });
        }
      })(),
      'switch',
    );
  }

  stop(): Promise<void> {
    return this.guard(this.engine.stop(), 'stop');
  }

  async getStatus(): Promise<{ state: RecState; stats?: RecStats }> {
    return { state: this.engine.state, stats: this.engine.lastStats };
  }

  openClapper(): void {
    window.open(this.clapperUrl, '_blank');
  }
}
