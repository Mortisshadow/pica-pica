import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";

const MAIN_WEBVIEW_LABEL = "main";
const CONTROLS_STATE_EVENT = "pica-player-controls-state";
const CONTROLS_ACTION_EVENT = "pica-player-controls-action";
const CONTROLS_READY_EVENT = "pica-player-controls-ready";

export interface PlayerControlsState {
  previousAvailable: boolean;
  previousTitle: string | null;
  nextAvailable: boolean;
  navigationPending: boolean;
}

export type PlayerControlsAction =
  | "previous"
  | "next"
  | "exit"
  | "interaction-start"
  | "interaction-end";

export function listenForPlayerControlsState(
  handler: (state: PlayerControlsState) => void,
): Promise<UnlistenFn> {
  return listen<PlayerControlsState>(CONTROLS_STATE_EVENT, ({ payload }) => handler(payload));
}

export function sendPlayerControlsAction(action: PlayerControlsAction): Promise<void> {
  return emitTo(MAIN_WEBVIEW_LABEL, CONTROLS_ACTION_EVENT, { action });
}

export function announcePlayerControlsReady(): Promise<void> {
  return emitTo(MAIN_WEBVIEW_LABEL, CONTROLS_READY_EVENT);
}
