/** Mensagens trocadas entre UI ↔ service worker ↔ offscreen ↔ worker de gravação. */

export type RecState = 'idle' | 'starting' | 'recording' | 'paused' | 'switching' | 'stopping';

export interface RecOptions {
  mic: boolean;
  /** Reproduz localmente o áudio capturado (útil quando a captura de aba silencia a aba). */
  monitor: boolean;
}

export interface RecStats {
  recordingId: string;
  elapsedMs: number;
  bytesWritten: number;
  videoFrames: number;
  repeatedFrames: number;
  /** encodes que levaram mais que 1 intervalo de frame (indício de sobrecarga) */
  slowEncodes: number;
  /** frames entregues pela captura / descartados antes de chegar ao worker (MediaStreamTrackProcessor) */
  captureFrames: number;
  captureDiscarded: number;
  audioBlocks: number;
  audioDriftMs: number;
  audioMaxDriftMs: number;
  audioResyncs: number;
  videoCodec: string;
  audioCodec: string;
  sourceSize: string;
  hasSystemAudio: boolean;
  hasMic: boolean;
}

/** Fonte escolhida no seletor do desktopCapture. */
export interface DesktopPick {
  streamId: string;
  canAudio: boolean;
}

/**
 * UI (página da extensão / janela do seletor / atalhos) → service worker.
 * O seletor precisa ser aberto por uma página (no SW ele não abre): a página escolhe a fonte
 * e envia o `pick`. Sem `pick`, o SW abre a janela do seletor (caso dos atalhos).
 */
export type BgRequest =
  | { target: 'bg'; type: 'start'; opts: RecOptions; pick?: DesktopPick }
  | { target: 'bg'; type: 'start-cancel' }
  | { target: 'bg'; type: 'pause' }
  | { target: 'bg'; type: 'resume' }
  /** pausa e marca "trocando fonte" antes de abrir o seletor */
  | { target: 'bg'; type: 'switch-begin' }
  /** aplica a nova fonte (ou cancela, com pick null) e retoma se estava gravando */
  | { target: 'bg'; type: 'switch-end'; pick: DesktopPick | null }
  | { target: 'bg'; type: 'stop' }
  | { target: 'bg'; type: 'get-status' };

/** Service worker → offscreen */
export type OffscreenRequest =
  | ({ target: 'offscreen'; type: 'start'; recordingId: string; opts: RecOptions } & DesktopPick)
  | { target: 'offscreen'; type: 'pause' }
  | { target: 'offscreen'; type: 'resume' }
  | ({ target: 'offscreen'; type: 'switch' } & DesktopPick)
  | { target: 'offscreen'; type: 'stop' };

/** Offscreen → service worker / UIs (broadcast) */
export type StatusEvent =
  | { target: 'status'; type: 'state'; state: RecState; stats?: RecStats; error?: string }
  | { target: 'status'; type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  | { target: 'status'; type: 'finished'; recordingId: string; stats: RecStats };

/** Offscreen main thread → worker */
export type WorkerRequest =
  | {
      type: 'start';
      recordingId: string;
      video: ReadableStream<VideoFrame>;
      audio: ReadableStream<AudioData>;
      sourceSize: string;
      hasSystemAudio: boolean;
      hasMic: boolean;
    }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'swap-video'; video: ReadableStream<VideoFrame>; sourceSize: string; hasSystemAudio: boolean }
  | { type: 'stop' };

/** Worker → offscreen main thread */
export type WorkerEvent =
  | { type: 'started'; videoCodec: string; audioCodec: string }
  | { type: 'stats'; stats: RecStats }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  | { type: 'finalized'; stats: RecStats }
  | { type: 'error'; message: string };

export const OUTPUT_WIDTH = 1920;
export const OUTPUT_HEIGHT = 1080;
export const OUTPUT_FPS = 30;
export const VIDEO_BITRATE = 4_000_000;
export const AUDIO_BITRATE = 128_000;
export const AUDIO_SAMPLE_RATE = 48_000;
