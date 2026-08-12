import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { demoBootstrap, demoClipPage, demoLibrary } from "@/data/demo-library";
import type {
  ArtworkKind,
  BootstrapState,
  ClipCursor,
  ClipPage,
  LibrarySnapshot,
  MetadataSearchResult,
  MetadataUpdate,
  ProviderSettings,
  ScanResult,
} from "@/types/library";
import type {
  ExternalPlaybackSession,
  ExternalPlayer,
  ExternalPlayerAvailability,
} from "@/types/player";
import type { LibraryElectronApi } from "@/types/electron";

const electronApi = (): LibraryElectronApi | undefined => typeof window !== "undefined" ? window.picaPica : undefined;
const desktopInvoke = <T>(method: string, args?: unknown) => { const api = electronApi(); return api ? api.invoke<T>(method, args) : null; };

const pause = (duration = 350) => new Promise((resolve) => window.setTimeout(resolve, duration));

export const libraryClient = {
  isDesktop: () => isTauri() || Boolean(electronApi()),

  async bootstrap(): Promise<BootstrapState> {
    const electron = desktopInvoke<BootstrapState>("get_bootstrap");
    if (electron) return electron;
    if (!isTauri()) {
      await pause();
      return demoBootstrap;
    }
    return invoke<BootstrapState>("get_bootstrap");
  },

  async pickRoot(): Promise<string | null> {
    if (electronApi()) return electronApi()!.pickRoot();
    if (!isTauri()) return "/Demo/OBS Replay Buffer";
    const selected = await open({
      title: "Choose the folder containing your OBS clips",
      directory: true,
      multiple: false,
    });
    return typeof selected === "string" ? selected : null;
  },

  async configure(rootPath: string): Promise<ScanResult> {
    const electron = desktopInvoke<ScanResult>("configure_library", { rootPath });
    if (electron) return electron;
    if (!isTauri()) {
      await pause(800);
      return {
        library: demoLibrary,
        gamesDiscovered: demoLibrary.games.length,
        clipsDiscovered: demoLibrary.games.reduce((sum, game) => sum + game.clipCount, 0),
        clipsProbed: 0,
        clipsReused: demoLibrary.games.reduce((sum, game) => sum + game.clipCount, 0),
        thumbnailsCreated: 0,
        warnings: [],
      };
    }
    return invoke<ScanResult>("configure_library", { rootPath });
  },

  async scan(): Promise<ScanResult> {
    const electron = desktopInvoke<ScanResult>("scan_library");
    if (electron) return electron;
    if (!isTauri()) return this.configure(demoLibrary.rootPath);
    return invoke<ScanResult>("scan_library");
  },

  async snapshot(): Promise<LibrarySnapshot> {
    const electron = desktopInvoke<LibrarySnapshot>("get_library");
    if (electron) return electron;
    if (!isTauri()) return demoLibrary;
    return invoke<LibrarySnapshot>("get_library");
  },

  async gameClips(gameId: string, cursor: ClipCursor | null, limit = 48): Promise<ClipPage> {
    const electron = desktopInvoke<ClipPage>("get_game_clips", { gameId, cursor, limit });
    if (electron) return electron;
    if (!isTauri()) {
      await pause(120);
      return demoClipPage(gameId, cursor, limit);
    }
    return invoke<ClipPage>("get_game_clips", { gameId, cursor, limit });
  },

  async externalPlayerAvailability(): Promise<ExternalPlayerAvailability> {
    const electron = desktopInvoke<ExternalPlayerAvailability>("get_external_player_availability");
    if (electron) return electron;
    if (!isTauri()) {
      return {
        players: [
          { player: "mpv", available: false, diagnostic: "External playback is available in the desktop app." },
          { player: "vlc", available: false, diagnostic: "External playback is available in the desktop app." },
        ],
        recommended: null,
      };
    }
    return invoke<ExternalPlayerAvailability>("get_external_player_availability");
  },

  async openExternalPlaylist(gameId: string, clipId: string, player: ExternalPlayer): Promise<ExternalPlaybackSession> {
    const electron = desktopInvoke<ExternalPlaybackSession>("open_external_playlist", { gameId, clipId, player });
    if (electron) return electron;
    return invoke<ExternalPlaybackSession>("open_external_playlist", { gameId, clipId, player });
  },

  async stopExternalPlayer(sessionId: number): Promise<void> {
    const electron = desktopInvoke<void>("stop_external_player", { sessionId });
    if (electron) return electron;
    if (!isTauri()) return;
    return invoke<void>("stop_external_player", { sessionId });
  },

  async setFullscreen(fullscreen: boolean): Promise<void> {
    if (electronApi()) { await electronApi()!.setFullscreen(fullscreen); return; }
    if (isTauri()) {
      await getCurrentWindow().setFullscreen(fullscreen);
      return;
    }
    if (fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (!fullscreen && document.fullscreenElement) await document.exitFullscreen();
  },

  async updateMetadata(update: MetadataUpdate): Promise<LibrarySnapshot> {
    const electron = desktopInvoke<LibrarySnapshot>("update_game_metadata", { update });
    if (electron) return electron;
    if (!isTauri()) {
      const game = demoLibrary.games.find((item) => item.id === update.gameId);
      if (game) {
        Object.assign(game, update, { metadataStatus: "manual" as const });
      }
      return structuredClone(demoLibrary);
    }
    return invoke<LibrarySnapshot>("update_game_metadata", { update });
  },

  async providerSettings(): Promise<ProviderSettings> {
    const electron = desktopInvoke<ProviderSettings>("get_provider_settings");
    if (electron) return electron;
    if (!isTauri()) return { rawgConfigured: false, steamGridDbConfigured: false };
    return invoke<ProviderSettings>("get_provider_settings");
  },

  async saveProviderKey(provider: "rawg" | "steamgriddb", apiKey: string): Promise<ProviderSettings> {
    const electron = desktopInvoke<ProviderSettings>("save_provider_api_key", { update: { provider, apiKey } });
    if (electron) return electron;
    if (!isTauri()) {
      await pause();
      return {
        rawgConfigured: provider === "rawg" && Boolean(apiKey.trim()),
        steamGridDbConfigured: provider === "steamgriddb" && Boolean(apiKey.trim()),
      };
    }
    return invoke<ProviderSettings>("save_provider_api_key", { update: { provider, apiKey } });
  },

  async searchMetadata(query: string): Promise<MetadataSearchResult[]> {
    const electron = desktopInvoke<MetadataSearchResult[]>("search_game_metadata", { query });
    if (electron) return electron;
    if (!isTauri()) {
      await pause();
      return demoLibrary.games
        .filter((game) => game.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
        .map((game) => ({
          providerId: game.metadataProviderId ?? game.id,
          title: game.title,
          releaseYear: game.releaseYear,
          genres: game.genres,
          platforms: ["PC"],
        }));
    }
    return invoke<MetadataSearchResult[]>("search_game_metadata", { query });
  },

  async applyMetadata(gameId: string, rawgId: string): Promise<LibrarySnapshot> {
    const electron = desktopInvoke<LibrarySnapshot>("apply_game_metadata", { selection: { gameId, rawgId } });
    if (electron) return electron;
    if (!isTauri()) {
      await pause();
      const candidate = demoLibrary.games.find((game) => game.metadataProviderId === rawgId || game.id === rawgId);
      const target = demoLibrary.games.find((game) => game.id === gameId);
      if (candidate && target) Object.assign(target, candidate, { id: gameId, folderPath: target.folderPath, folderName: target.folderName, clipCount: target.clipCount });
      return structuredClone(demoLibrary);
    }
    return invoke<LibrarySnapshot>("apply_game_metadata", { selection: { gameId, rawgId } });
  },

  async pickArtwork(kind: ArtworkKind): Promise<string | null> {
    if (electronApi()) return electronApi()!.pickArtwork(kind);
    if (!isTauri()) return null;
    const selected = await open({
      title: kind === "hero" ? "Choose a custom hero banner" : "Choose a custom poster",
      directory: false,
      multiple: false,
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }],
    });
    return typeof selected === "string" ? selected : null;
  },

  async setCustomArtwork(gameId: string, kind: ArtworkKind, sourcePath: string): Promise<LibrarySnapshot> {
    const electron = desktopInvoke<LibrarySnapshot>("set_custom_artwork", { update: { gameId, kind, sourcePath } });
    if (electron) return electron;
    if (!isTauri()) return structuredClone(demoLibrary);
    return invoke<LibrarySnapshot>("set_custom_artwork", { update: { gameId, kind, sourcePath } });
  },

  async openExternal(url: string): Promise<void> {
    const target = new URL(url);
    if (target.protocol !== "https:") throw new Error("Only secure HTTPS links can be opened.");
    if (electronApi()) { await electronApi()!.openExternal(target.href); return; }
    if (isTauri()) {
      await openUrl(target.href);
      return;
    }
    const opened = window.open(target.href, "_blank");
    if (!opened) throw new Error("The browser blocked the new tab. Allow pop-ups and try again.");
    opened.opener = null;
  },

  assetUrl(path: string | null): string | null {
    if (!path) return null;
    if (electronApi()) return electronApi()!.assetUrl(path);
    if (!isTauri()) return null;
    return convertFileSrc(path);
  },
};
