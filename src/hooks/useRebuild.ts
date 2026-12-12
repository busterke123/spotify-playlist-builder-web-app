import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { createHistoryEntry, historySummary } from "../lib/history";
import { applyPreview, preparePreview } from "../lib/rebuildService";
import { recordRebuildHistory } from "../lib/storage";
import type {
  ConfigurationRebuildState,
  ConfigurationStoreSnapshot,
  PlaylistConfigurationDraft,
  PlaylistRebuildPreview,
  SpotifySession
} from "../lib/types";

export interface PreviewState {
  configuration: PlaylistConfigurationDraft;
  preview: PlaylistRebuildPreview;
  isApplying: boolean;
  progressMessage: string | null;
}

interface UseRebuildOptions {
  session: SpotifySession | null;
  updateSession: (session: SpotifySession) => void;
  setSnapshot: Dispatch<SetStateAction<ConfigurationStoreSnapshot>>;
  onError: (message: string) => void;
}

/**
 * Browser rebuild flow: prepare a preview for one configuration, then confirm it to
 * replace the target playlist and record history. One operation runs at a time.
 */
export function useRebuild({ session, updateSession, setSnapshot, onError }: UseRebuildOptions) {
  const [previewState, setPreviewState] = useState<PreviewState | null>(null);
  const [statesByConfigurationID, setStatesByConfigurationID] = useState<Record<string, ConfigurationRebuildState>>({});
  const [activeConfigurationID, setActiveConfigurationID] = useState<string | null>(null);

  const preparePreviewFor = async (configuration: PlaylistConfigurationDraft) => {
    if (activeConfigurationID) {
      onError("A rebuild is already running. Wait for it to finish before starting another one.");
      return;
    }

    if (!session) {
      onError("Connect Spotify first.");
      return;
    }

    setActiveConfigurationID(configuration.id);
    setStatesByConfigurationID((currentState) => ({
      ...currentState,
      [configuration.id]: { type: "preparing-preview", step: "Preparing rebuild preview…" }
    }));

    try {
      const result = await preparePreview({
        configuration,
        session,
        onProgress: (step) => {
          setStatesByConfigurationID((currentState) => ({
            ...currentState,
            [configuration.id]: { type: "preparing-preview", step }
          }));
        }
      });
      updateSession(result.session);
      setStatesByConfigurationID((currentState) => ({
        ...currentState,
        [configuration.id]: { type: "idle" }
      }));
      setPreviewState({
        configuration,
        preview: result.preview,
        isApplying: false,
        progressMessage: null
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not prepare rebuild preview.";
      setStatesByConfigurationID((currentState) => ({
        ...currentState,
        [configuration.id]: { type: "failed", message }
      }));
      onError(message);
    } finally {
      setActiveConfigurationID(null);
    }
  };

  const confirmPreview = async () => {
    if (!previewState || !session) {
      return;
    }

    if (activeConfigurationID) {
      onError("A rebuild is already running. Wait for it to finish before starting another one.");
      return;
    }

    const configurationID = previewState.configuration.id;
    setActiveConfigurationID(configurationID);
    setPreviewState({
      ...previewState,
      isApplying: true,
      progressMessage: "Preparing rebuild…"
    });
    setStatesByConfigurationID((currentState) => ({
      ...currentState,
      [configurationID]: { type: "rebuilding", step: "Preparing rebuild…" }
    }));

    try {
      const result = await applyPreview({
        preview: previewState.preview,
        session,
        onProgress: (step) => {
          setPreviewState((currentState) =>
            currentState
              ? {
                  ...currentState,
                  progressMessage: step
                }
              : currentState
          );
          setStatesByConfigurationID((currentState) => ({
            ...currentState,
            [configurationID]: { type: "rebuilding", step }
          }));
        }
      });
      updateSession(result.session);
      const historyEntry = createHistoryEntry({
        configurationID,
        preview: previewState.preview,
        finishedAt: result.rebuiltAt
      });
      setSnapshot((currentSnapshot) => recordRebuildHistory(currentSnapshot, historyEntry));
      setStatesByConfigurationID((currentState) => ({
        ...currentState,
        [configurationID]: {
          type: "succeeded",
          message: historySummary(historyEntry),
          rebuiltAt: result.rebuiltAt
        }
      }));
      setPreviewState(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not rebuild playlist.";
      const historyEntry = createHistoryEntry({
        configurationID,
        preview: previewState.preview,
        finishedAt: new Date().toISOString(),
        errorMessage: message
      });
      setSnapshot((currentSnapshot) => recordRebuildHistory(currentSnapshot, historyEntry));
      setStatesByConfigurationID((currentState) => ({
        ...currentState,
        [configurationID]: { type: "failed", message }
      }));
      setPreviewState((currentState) =>
        currentState
          ? {
              ...currentState,
              isApplying: false,
              progressMessage: null
            }
          : currentState
      );
      onError(message);
    } finally {
      setActiveConfigurationID(null);
    }
  };

  const closePreview = () => setPreviewState(null);

  /** Clears all rebuild state, for example after importing a backup. */
  const reset = () => {
    setPreviewState(null);
    setStatesByConfigurationID({});
    setActiveConfigurationID(null);
  };

  return {
    previewState,
    statesByConfigurationID,
    activeConfigurationID,
    preparePreview: preparePreviewFor,
    confirmPreview,
    closePreview,
    reset
  };
}
