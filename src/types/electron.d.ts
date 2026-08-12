import type { ArtworkKind } from "./library";
export interface LibraryElectronApi {
  invoke<T>(method: string, args?: unknown): Promise<T>;
  pickRoot(): Promise<string | null>;
  pickArtwork(kind: ArtworkKind): Promise<string | null>;
  setFullscreen(fullscreen: boolean): Promise<void>;
  openExternal(url: string): Promise<void>;
  assetUrl(path: string): string;
}
declare global { interface Window { picaPica?: LibraryElectronApi } }
export {};
