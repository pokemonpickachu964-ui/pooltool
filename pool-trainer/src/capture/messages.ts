import type { CaptureProblem } from './capture';

/** What went wrong with a capture and what to do about it. */
export const CAPTURE_MESSAGES: Record<CaptureProblem, string> = {
  unsupported:
    'This browser cannot capture the screen. Use a current desktop version of Chrome, Edge, Firefox or Safari.',
  framed:
    'This page is inside a frame that is not allowed to capture the screen. Open it in its own browser tab and try again.',
  refused:
    'Nothing was captured, because no window was chosen or permission was refused. Press Capture screen to try again.',
  system:
    'Your system did not let the browser capture the screen. On a Mac, allow your browser under System Settings, Privacy & Security, Screen Recording, then restart it.',
  stopped:
    'Sharing stopped before a picture was taken. Keep the window open and not minimised, then try again.',
  'no-frame':
    'The window sent no picture. Make sure it is open and not minimised, then try again.',
  blank:
    'The captured picture was blank, so it was not analysed. The window may be minimised or protected from capture.',
  failed: 'The capture failed. Nothing was analysed. Please try again.',
};
