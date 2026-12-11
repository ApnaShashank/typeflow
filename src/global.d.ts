import type { TypeFlowAPI } from '../electron/preload';

declare global {
  interface Window {
    typeflow: TypeFlowAPI;
  }
}

export {};
