/**
 * Offscreen document (extensão): hospeda o RecorderEngine e recebe comandos do service worker.
 * Fica invisível, então não aparece na gravação e sobrevive ao ciclo de vida do SW.
 */
import { streamFromDesktopId } from '@/core/recording/capture';
import { RecorderEngine } from '@/core/recording/engine';
import type { OffscreenRequest, StatusEvent } from '@/core/recording/protocol';

const engine = new RecorderEngine((ev: StatusEvent) => {
  chrome.runtime.sendMessage(ev).catch(() => undefined);
});

chrome.runtime.onMessage.addListener((msg: OffscreenRequest, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  (async () => {
    switch (msg.type) {
      case 'start':
        await engine.start(msg.recordingId, await streamFromDesktopId(msg), msg.opts);
        return { ok: true };
      case 'pause':
        engine.pause();
        return { ok: true };
      case 'resume':
        engine.resume();
        return { ok: true };
      case 'switch':
        engine.switchTo(await streamFromDesktopId(msg));
        return { ok: true };
      case 'stop':
        return { ok: true, stats: await engine.stop() };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
