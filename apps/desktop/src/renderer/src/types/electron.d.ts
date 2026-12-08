import type { SubtitleStudioBridge } from '../../../preload/index.ts';

declare global {
  interface Window {
    subtitleStudio: SubtitleStudioBridge;
  }
}
