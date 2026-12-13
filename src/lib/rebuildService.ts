import { buildPreview, buildSelection } from "./rebuildEngine";
import { SpotifyRequestError, fetchPlaylistTracks, replacePlaylistTracks } from "./spotifyApi";
import type { PlaylistConfigurationDraft, PlaylistRebuildPreview, SpotifySession } from "./types";

export async function preparePreview(params: {
  configuration: PlaylistConfigurationDraft;
  session: SpotifySession;
  onProgress?: (step: string) => void;
}): Promise<{ preview: PlaylistRebuildPreview; session: SpotifySession }> {
  params.onProgress?.("Loading source playlists…");

  let currentSession = params.session;
  const sourceTracks = [];
  for (const [index, sourcePlaylist] of params.configuration.sourcePlaylists.entries()) {
    let response;
    try {
      response = await fetchPlaylistTracks(currentSession, sourcePlaylist.playlistID);
    } catch (error) {
      if (error instanceof SpotifyRequestError && (error.status === 403 || error.status === 404)) {
        // Names the position, not the playlist: scheduled rebuild logs must not contain playlist names.
        throw new Error(
          `Spotify did not return the tracks of source playlist ${index + 1} (${error.status}). ` +
            "It may have been deleted, or you only follow it: Spotify only returns the tracks of playlists you own or collaborate on."
        );
      }
      throw error;
    }
    currentSession = response.session;
    sourceTracks.push(...response.tracks);
  }

  params.onProgress?.("Selecting tracks…");
  const selection = buildSelection(params.configuration, sourceTracks);

  return {
    preview: buildPreview(params.configuration, selection),
    session: currentSession
  };
}

export async function applyPreview(params: {
  preview: PlaylistRebuildPreview;
  session: SpotifySession;
  onProgress?: (step: string) => void;
}): Promise<{ rebuiltAt: string; session: SpotifySession }> {
  params.onProgress?.("Updating target playlist…");
  const nextSession = await replacePlaylistTracks(
    params.session,
    params.preview.targetPlaylistID,
    params.preview.selection.selectedTracks.map((track) => track.uri)
  );

  return {
    rebuiltAt: new Date().toISOString(),
    session: nextSession
  };
}
