import type { Picture } from '../vision/picture';
import { captureFrame, CaptureError, problemFrom, type Share } from './capture';

/** Frames larger than this are scaled down, to keep the analysis quick (px). */
const MAX_SIDE = 2560;

/** Options that TypeScript's DOM types do not list yet. Browsers ignore unknown ones. */
interface ShareOptions extends DisplayMediaStreamOptions {
  selfBrowserSurface: 'exclude';
  surfaceSwitching: 'exclude';
  monitorTypeSurfaces: 'include';
  controller?: unknown;
}

/** Keeps this page in front after a window or tab is chosen, where the browser can. */
function stayInFront(): unknown {
  const Controller = (globalThis as Record<string, unknown>)['CaptureController'] as
    | (new () => { setFocusBehavior?(behavior: string): void })
    | undefined;
  if (!Controller) return undefined;
  const controller = new Controller();
  try {
    controller.setFocusBehavior?.('no-focus-change');
  } catch {
    // Not every source supports this, and the capture works without it.
  }
  return controller;
}

async function openShare(): Promise<Share> {
  // Typed as always present, but missing on phones and on pages served over plain http.
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (typeof devices?.getDisplayMedia !== 'function') throw new CaptureError('unsupported');
  const controller = stayInFront();
  const options: ShareOptions = {
    video: true,
    audio: false,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'include',
    ...(controller === undefined ? {} : { controller }),
  };
  const stream = await devices.getDisplayMedia(options);
  const track = stream.getVideoTracks()[0];
  const close = (): void => stream.getTracks().forEach((each) => each.stop());
  if (!track) {
    close();
    throw new CaptureError('no-frame');
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  // Playing can be refused in the background. The frames that arrive are what counts.
  void video.play().catch(() => undefined);

  const canvas = document.createElement('canvas');
  return {
    get live() {
      return track.readyState === 'live' && !track.muted;
    },
    read(): Picture | null {
      const { videoWidth, videoHeight } = video;
      const ready = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
      if (!ready || videoWidth === 0 || videoHeight === 0) return null;
      const scale = Math.min(1, MAX_SIDE / Math.max(videoWidth, videoHeight));
      canvas.width = Math.round(videoWidth * scale);
      canvas.height = Math.round(videoHeight * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new CaptureError('failed');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    },
    close() {
      close();
      video.srcObject = null;
    },
  };
}

/** Asks the player to choose a screen or window and returns one frame of it. */
export async function captureScreen(): Promise<Picture> {
  try {
    return await captureFrame(openShare, (ms) => new Promise((done) => setTimeout(done, ms)));
  } catch (error) {
    throw new CaptureError(problemFrom(error));
  }
}
