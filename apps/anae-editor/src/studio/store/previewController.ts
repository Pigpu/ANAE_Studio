import type {
  AneApiClient,
  PreviewOptions,
  RenderedWav,
} from "../../../../../packages/anae-api-client/src/index.ts";

export const DEFAULT_PREVIEW_VOLUME = 0.2;

export interface PreviewAudioHost {
  attachAndPlay(wav: Blob, volume: number, onEnded: () => void): Promise<void>;
  stopAndRelease(): void;
}

export interface PreviewStateSnapshot {
  readonly playing: boolean;
  readonly loading: boolean;
  readonly volume: number;
  readonly generation: number;
}

export type PreviewPlayResult =
  | { readonly status: "played"; readonly rendered: RenderedWav }
  | { readonly status: "cancelled" }
  | { readonly status: "playback-blocked"; readonly error: unknown }
  | { readonly status: "failed"; readonly error: unknown };

export interface PreviewController {
  snapshot(): PreviewStateSnapshot;
  play(sessionId: string, options?: PreviewOptions): Promise<PreviewPlayResult>;
  stop(): void;
  invalidate(): void;
  subscribe(listener: (state: PreviewStateSnapshot) => void): () => void;
}

/**
 * Manages user-gesture preview playback lifecycle against `POST /projects/{sid}/preview`.
 *
 * Contract guarantees:
 * - Default playback volume is strictly 0.2.
 * - Calling `stop()`, `invalidate()`, or starting a newer preview bumps a monotonic
 *   generation token BEFORE touching audio output.
 * - Any in-flight HTTP response whose generation no longer matches is discarded and
 *   never attaches a source, calls `play()`, or updates playback state.
 */
export function createPreviewController(
  client: Pick<AneApiClient, "previewWav">,
  audioHost: PreviewAudioHost,
  volume = DEFAULT_PREVIEW_VOLUME,
): PreviewController {
  const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : DEFAULT_PREVIEW_VOLUME;
  let generation = 0;
  let playing = false;
  let loading = false;
  const listeners = new Set<(state: PreviewStateSnapshot) => void>();

  function currentSnapshot(): PreviewStateSnapshot {
    return {
      playing,
      loading,
      volume: safeVolume,
      generation,
    };
  }

  function emit(): void {
    const snap = currentSnapshot();
    for (const listener of listeners) listener(snap);
  }

  function stopInternal(): void {
    generation += 1;
    audioHost.stopAndRelease();
    playing = false;
    loading = false;
    emit();
  }

  return {
    snapshot: currentSnapshot,
    stop(): void {
      stopInternal();
    },
    invalidate(): void {
      stopInternal();
    },
    async play(sessionId: string, options: PreviewOptions = { durationSeconds: 0.5 }): Promise<PreviewPlayResult> {
      stopInternal();
      const token = generation;
      loading = true;
      emit();

      let rendered: RenderedWav;
      try {
        rendered = await client.previewWav(sessionId, options);
      } catch (error) {
        if (token !== generation) return { status: "cancelled" };
        loading = false;
        playing = false;
        emit();
        return { status: "failed", error };
      }

      if (token !== generation) {
        return { status: "cancelled" };
      }

      loading = false;
      playing = true;
      emit();

      try {
        await audioHost.attachAndPlay(rendered.wav, safeVolume, () => {
          if (token !== generation) return;
          if (!playing) return;
          playing = false;
          emit();
        });
      } catch (error) {
        if (token !== generation) return { status: "cancelled" };
        playing = false;
        emit();
        return { status: "playback-blocked", error };
      }

      if (token !== generation) {
        audioHost.stopAndRelease();
        return { status: "cancelled" };
      }

      return { status: "played", rendered };
    },
    subscribe(listener: (state: PreviewStateSnapshot) => void): () => void {
      listeners.add(listener);
      listener(currentSnapshot());
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Browser `<audio>` adapter implementing {@link PreviewAudioHost}. */
export function createBrowserAudioHost(getElement: () => HTMLAudioElement | null): PreviewAudioHost {
  let activeUrl: string | null = null;
  let activeEndedHandler: (() => void) | null = null;

  function clearEndedListener(player: HTMLAudioElement | null): void {
    if (player !== null && activeEndedHandler !== null) {
      player.removeEventListener("ended", activeEndedHandler);
    }
    activeEndedHandler = null;
  }

  function revokeUrl(): void {
    if (activeUrl !== null) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
  }

  return {
    stopAndRelease(): void {
      const player = getElement();
      clearEndedListener(player);
      if (player !== null) {
        player.pause();
        player.removeAttribute("src");
        player.load();
      }
      revokeUrl();
    },
    async attachAndPlay(wav: Blob, volume: number, onEnded: () => void): Promise<void> {
      const player = getElement();
      if (player === null) {
        throw new Error("Preview audio element is missing.");
      }
      clearEndedListener(player);
      revokeUrl();

      const url = URL.createObjectURL(wav);
      activeUrl = url;
      activeEndedHandler = onEnded;
      player.addEventListener("ended", onEnded);
      player.src = url;
      player.volume = volume;
      await player.play();
    },
  };
}
