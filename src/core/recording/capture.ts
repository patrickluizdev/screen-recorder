/** Formas de obter o MediaStream da fonte de vídeo. */
import type { DesktopPick } from './protocol';

/**
 * Extensão: abre o seletor nativo a partir de uma PÁGINA da extensão (aba ou janela).
 * Chamado do service worker o seletor não abre (não há janela para ancorá-lo) — resultado do spike S1.
 * Sem `targetTab`, o streamId pode ser consumido por qualquer página da extensão (ex.: offscreen).
 */
export function pickDesktopSource(): Promise<DesktopPick | null> {
  return new Promise((resolve) => {
    chrome.desktopCapture.chooseDesktopMedia(['screen', 'window', 'tab', 'audio'], (streamId, options) => {
      if (chrome.runtime.lastError) console.warn('[capture] chooseDesktopMedia:', chrome.runtime.lastError.message);
      resolve(streamId ? { streamId, canAudio: !!options?.canRequestAudioTrack } : null);
    });
  });
}

/** Extensão: converte o streamId do desktopCapture em MediaStream. */
export function streamFromDesktopId({ streamId, canAudio }: DesktopPick): Promise<MediaStream> {
  const mandatory = { chromeMediaSource: 'desktop', chromeMediaSourceId: streamId };
  return navigator.mediaDevices.getUserMedia({
    audio: canAudio ? { mandatory } : false,
    video: { mandatory: { ...mandatory, maxWidth: 3840, maxHeight: 2160, maxFrameRate: 30 } },
  } as unknown as MediaStreamConstraints);
}

/**
 * App web: seletor padrão do navegador. Precisa ser chamado a partir de um gesto do usuário (clique/tecla).
 * Retorna null se o usuário cancelar.
 */
export async function captureDisplay(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 }, width: { max: 3840 }, height: { max: 2160 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      // Opções específicas do Chrome:
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      monitorTypeSurfaces: 'include',
    } as DisplayMediaStreamOptions);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotAllowedError') return null;
    throw e;
  }
}
