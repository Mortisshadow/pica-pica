import {
  ChevronLeft,
  ChevronRight,
  Minimize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  announcePlayerControlsReady,
  listenForPlayerControlsState,
  sendPlayerControlsAction,
  type PlayerControlsState,
} from "@/components/player/player-controls-overlay-bridge";
import { libraryClient } from "@/data/library-client";
import type { MpvSnapshot } from "@/types/player";

const SNAPSHOT_POLL_INTERVAL = 250;
const PREVIEW_SEEK_INTERVAL = 75;

const initialControlsState: PlayerControlsState = {
  previousAvailable: false,
  previousTitle: null,
  nextAvailable: false,
  navigationPending: false,
};

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--";
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainingSeconds = wholeSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}

export function FullscreenControlsOverlay() {
  const [snapshot, setSnapshot] = useState<MpvSnapshot | null>(null);
  const [controlsState, setControlsState] = useState(initialControlsState);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null);
  const previewSeekTimerRef = useRef<number | null>(null);
  const pendingPreviewSeekRef = useRef<{ sessionId: number; value: number } | null>(null);
  const interactionActiveRef = useRef(false);

  const reportInteraction = useCallback((active: boolean) => {
    if (interactionActiveRef.current === active) return;
    interactionActiveRef.current = active;
    void sendPlayerControlsAction(active ? "interaction-start" : "interaction-end").catch(() => undefined);
  }, []);

  useEffect(() => {
    let mounted = true;
    let unlisten: (() => void) | null = null;

    void listenForPlayerControlsState((state) => {
      if (mounted) setControlsState(state);
    }).then((dispose) => {
      if (mounted) unlisten = dispose;
      else dispose();
    }).catch(() => undefined);

    void announcePlayerControlsReady().catch(() => undefined);

    return () => {
      mounted = false;
      unlisten?.();
      if (interactionActiveRef.current) {
        interactionActiveRef.current = false;
        void sendPlayerControlsAction("interaction-end").catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "Escape" && event.key.toLocaleLowerCase() !== "f") return;
      event.preventDefault();
      void sendPlayerControlsAction("exit").catch(() => undefined);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    let mounted = true;
    let timer: number | null = null;

    const poll = () => {
      void libraryClient
        .mpvSnapshot()
        .then((result) => {
          if (mounted) setSnapshot(result);
        })
        .catch(() => undefined)
        .finally(() => {
          if (mounted) timer = window.setTimeout(poll, SNAPSHOT_POLL_INTERVAL);
        });
    };

    poll();
    return () => {
      mounted = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => () => {
    if (previewSeekTimerRef.current !== null) window.clearTimeout(previewSeekTimerRef.current);
  }, []);

  const applySnapshot = (operation: Promise<MpvSnapshot>) => {
    void operation
      .then(setSnapshot)
      .catch(() => undefined);
  };

  const drainPreviewSeek = () => {
    previewSeekTimerRef.current = null;
    const pending = pendingPreviewSeekRef.current;
    pendingPreviewSeekRef.current = null;
    if (!pending) return;
    void libraryClient.mpvPreviewSeek(pending.sessionId, pending.value).catch(() => undefined);
  };

  const previewSeek = (value: number) => {
    if (!snapshot) return;
    setSeekDraft(value);
    pendingPreviewSeekRef.current = { sessionId: snapshot.sessionId, value };
    if (previewSeekTimerRef.current === null) {
      previewSeekTimerRef.current = window.setTimeout(drainPreviewSeek, PREVIEW_SEEK_INTERVAL);
    }
  };

  const commitSeek = (value: number) => {
    if (!snapshot) return;
    if (previewSeekTimerRef.current !== null) window.clearTimeout(previewSeekTimerRef.current);
    previewSeekTimerRef.current = null;
    pendingPreviewSeekRef.current = null;
    const sessionId = snapshot.sessionId;
    void libraryClient
      .mpvSeek(sessionId, value)
      .then((result) => {
        setSnapshot(result);
        setSeekDraft(null);
      })
      .catch(() => setSeekDraft(null));
  };

  const commitVolume = (value: number) => {
    if (!snapshot) return;
    const sessionId = snapshot.sessionId;
    void libraryClient
      .mpvVolume(sessionId, value)
      .then((result) => {
        setSnapshot(result);
        setVolumeDraft(null);
      })
      .catch(() => setVolumeDraft(null));
  };

  const displayedPosition = seekDraft ?? snapshot?.positionSeconds ?? 0;
  const duration = snapshot?.durationSeconds ?? 0;
  const controlsReady = Boolean(snapshot?.mediaReady);

  return (
    <main className="player-controls-overlay-root">
      <section
        aria-label="Fullscreen video controls"
        onPointerEnter={() => reportInteraction(true)}
        onPointerLeave={() => reportInteraction(false)}
        onFocusCapture={() => reportInteraction(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) reportInteraction(false);
        }}
        className="flex size-full min-w-0 flex-col justify-center gap-2.5 rounded-2xl border border-white/20 bg-[#08090b] p-3 text-white"
      >
        <Slider
          aria-label="Playback position"
          aria-valuetext={`${formatDuration(displayedPosition)} of ${formatDuration(snapshot?.durationSeconds ?? null)}`}
          min={0}
          max={Math.max(duration, 1)}
          step={0.1}
          value={[Math.min(displayedPosition, Math.max(duration, 1))]}
          disabled={!controlsReady}
          onPointerDown={() => reportInteraction(true)}
          onValueChange={([value]) => previewSeek(value)}
          onValueCommit={([value]) => commitSeek(value)}
          className="h-4"
        />

        <div className="flex min-w-0 items-center gap-2 px-0.5">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Previous clip"
            title={controlsState.previousTitle ? `Previous: ${controlsState.previousTitle}` : "No previous clip"}
            disabled={!controlsState.previousAvailable || controlsState.navigationPending}
            onClick={() => void sendPlayerControlsAction("previous").catch(() => undefined)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label={snapshot?.paused ? "Play" : "Pause"}
            disabled={!controlsReady || !snapshot}
            onClick={() => {
              if (snapshot) applySnapshot(libraryClient.mpvPaused(snapshot.sessionId, !snapshot.paused));
            }}
          >
            {snapshot?.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Next clip"
            title={controlsState.nextAvailable ? "Next clip" : "No next clip"}
            disabled={!controlsState.nextAvailable || controlsState.navigationPending}
            onClick={() => void sendPlayerControlsAction("next").catch(() => undefined)}
          >
            <ChevronRight className="size-4" />
          </Button>

          <span className="w-28 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
            {formatDuration(displayedPosition)} / {formatDuration(snapshot?.durationSeconds ?? null)}
          </span>

          <div className="min-w-2 flex-1" />

          <Button
            size="icon"
            variant="ghost"
            aria-label={snapshot?.muted ? "Unmute" : "Mute"}
            disabled={!controlsReady || !snapshot}
            onClick={() => {
              if (snapshot) applySnapshot(libraryClient.mpvMuted(snapshot.sessionId, !snapshot.muted));
            }}
          >
            {snapshot?.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </Button>
          <Slider
            aria-label="Volume"
            min={0}
            max={100}
            step={1}
            value={[volumeDraft ?? snapshot?.volume ?? 100]}
            disabled={!controlsReady}
            onPointerDown={() => reportInteraction(true)}
            onValueChange={([value]) => setVolumeDraft(value)}
            onValueCommit={([value]) => commitVolume(value)}
            className="w-24 shrink-0"
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label="Exit fullscreen"
            title="Exit fullscreen (Esc)"
            onClick={() => void sendPlayerControlsAction("exit").catch(() => undefined)}
          >
            <Minimize2 className="size-4" />
          </Button>
        </div>
      </section>
    </main>
  );
}
