import type { PlaylistRebuildSourceTrack, PlaylistSummary, SpotifySession } from "./types";
import { ensureValidSession } from "./spotifyAuth";

/**
 * Item counts on a playlist object. Spotify renamed `tracks` to `items` in its February 2026
 * Web API changes; apps that still get the old shape have `tracks`, so read both.
 */
interface SpotifyPlaylistCounts {
  items?: { total?: number | null } | null;
  tracks?: { total?: number | null } | null;
}

interface SpotifyPlaylistPageResponse {
  items: Array<
    SpotifyPlaylistCounts & {
      id: string;
      name: string;
      owner?: { id?: string | null; display_name?: string | null } | null;
      collaborative?: boolean | null;
      public?: boolean | null;
    }
  >;
  next: string | null;
}

interface SpotifyCurrentUserResponse {
  id: string;
}

interface SpotifyTrackPageResponse {
  items: Array<{
    is_local: boolean;
    item?: {
      id?: string | null;
      uri?: string | null;
    } | null;
  }>;
  next: string | null;
}

const maxRateLimitRetries = 3;
/** The longest rate-limit wait worth sitting through; a longer Retry-After fails the request instead. */
const maxRateLimitWaitMs = 60_000;

/** A Spotify Web API request that failed, with its HTTP status. */
export class SpotifyRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SpotifyRequestError";
    this.status = status;
  }
}

/** Since July 2026 a used-up Development Mode quota is a 429 whose JSON body has `"reason": "QUOTA_EXCEEDED"`. */
function isQuotaExceeded(body: string): boolean {
  return /"reason"\s*:\s*"QUOTA_EXCEEDED"/.test(body);
}

function playlistItemCount(playlist: SpotifyPlaylistCounts): number | null {
  return playlist.items?.total ?? playlist.tracks?.total ?? null;
}

type SessionValidator = (session: SpotifySession) => Promise<SpotifySession>;

let sessionValidator: SessionValidator = ensureValidSession;

/** Lets the headless scheduled rebuild refresh tokens without browser storage. */
export function setSessionValidator(validator: SessionValidator): void {
  sessionValidator = validator;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function spotifyRequest<T>(
  session: SpotifySession,
  input: string,
  init?: RequestInit
): Promise<{ data: T; session: SpotifySession }> {
  const validSession = await sessionValidator(session);

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(input, {
      ...init,
      headers: {
        Authorization: `Bearer ${validSession.accessToken}`,
        ...(init?.headers ?? {})
      }
    });

    if (response.status === 429) {
      const message = await response.text();
      if (isQuotaExceeded(message)) {
        // Waiting does not help: the quota is shared by the developer account and resets later.
        throw new SpotifyRequestError(
          429,
          "Spotify request failed (429): the Spotify API quota for this developer account is used up. Try again later."
        );
      }
      const retryAfterSeconds = Number(response.headers.get("Retry-After"));
      const baseSeconds = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds : 1;
      const waitMs = baseSeconds * 1000 * 2 ** attempt;
      if (attempt < maxRateLimitRetries && waitMs <= maxRateLimitWaitMs) {
        await delay(waitMs);
        continue;
      }
      throw new SpotifyRequestError(429, `Spotify request failed (429): ${message || response.statusText}`);
    }

    if (!response.ok) {
      const message = await response.text();
      throw new SpotifyRequestError(
        response.status,
        `Spotify request failed (${response.status}): ${message || response.statusText}`
      );
    }

    if (response.status === 204) {
      return { data: undefined as T, session: validSession };
    }

    return {
      data: (await response.json()) as T,
      session: validSession
    };
  }
}

export async function fetchCurrentUserPlaylists(session: SpotifySession): Promise<{
  playlists: PlaylistSummary[];
  session: SpotifySession;
}> {
  // The current user's ID tells owned playlists from followed ones: Spotify only returns
  // the items of playlists the user owns or collaborates on.
  const currentUserResponse = await spotifyRequest<SpotifyCurrentUserResponse>(
    session,
    "https://api.spotify.com/v1/me"
  );
  const currentUserID = currentUserResponse.data.id;
  let currentURL = "https://api.spotify.com/v1/me/playlists?limit=50";
  let currentSession = currentUserResponse.session;
  const playlists: PlaylistSummary[] = [];

  while (currentURL) {
    const response = await spotifyRequest<SpotifyPlaylistPageResponse>(currentSession, currentURL);
    currentSession = response.session;
    playlists.push(
      ...response.data.items.map((item) => {
        const ownerID = item.owner?.id ?? null;
        return {
          id: item.id,
          name: item.name,
          ownerDisplayName: item.owner?.display_name ?? "Unknown owner",
          trackCount: playlistItemCount(item),
          isPublic: item.public ?? null,
          // Without an owner ID there is nothing to compare, so do not flag the playlist.
          isOwnOrCollaborative: item.collaborative === true || ownerID === null || ownerID === currentUserID
        };
      })
    );
    currentURL = response.data.next ?? "";
  }

  return {
    playlists: playlists.sort((lhs, rhs) => lhs.name.localeCompare(rhs.name)),
    session: currentSession
  };
}

export async function createPlaylist(
  session: SpotifySession,
  name: string,
  isPublic = false
): Promise<{ playlist: PlaylistSummary; session: SpotifySession }> {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error("Enter a target playlist name before creating it in Spotify.");
  }

  // POST /users/{user_id}/playlists was removed in Spotify's February 2026 Web API changes.
  const createResponse = await spotifyRequest<
    SpotifyPlaylistCounts & {
      id: string;
      name: string;
      public?: boolean | null;
      owner?: { display_name?: string | null };
    }
  >(session, "https://api.spotify.com/v1/me/playlists", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: trimmedName,
      public: isPublic
    })
  });

  return {
    playlist: {
      id: createResponse.data.id,
      name: createResponse.data.name,
      ownerDisplayName:
        createResponse.data.owner?.display_name ?? "You",
      trackCount: playlistItemCount(createResponse.data) ?? 0,
      isPublic: createResponse.data.public ?? null,
      isOwnOrCollaborative: true
    },
    session: createResponse.session
  };
}

export async function fetchPlaylistTracks(
  session: SpotifySession,
  playlistID: string
): Promise<{ tracks: PlaylistRebuildSourceTrack[]; session: SpotifySession }> {
  const encodedPlaylistID = encodeURIComponent(playlistID.trim());
  let currentURL = `https://api.spotify.com/v1/playlists/${encodedPlaylistID}/items?limit=100`;
  let currentSession = session;
  const tracks: PlaylistRebuildSourceTrack[] = [];

  while (currentURL) {
    const response = await spotifyRequest<SpotifyTrackPageResponse>(currentSession, currentURL);
    currentSession = response.session;
    tracks.push(
      ...response.data.items.map((item) => ({
        sourcePlaylistID: playlistID,
        trackID: item.item?.id ?? null,
        uri: item.item?.uri ?? null,
        isLocal: item.is_local || !item.item
      }))
    );
    currentURL = response.data.next ?? "";
  }

  return { tracks, session: currentSession };
}

async function mutatePlaylistTracks(
  session: SpotifySession,
  playlistID: string,
  method: "PUT" | "POST",
  trackURIs: string[]
): Promise<SpotifySession> {
  const encodedPlaylistID = encodeURIComponent(playlistID.trim());
  const response = await spotifyRequest<void>(
    session,
    `https://api.spotify.com/v1/playlists/${encodedPlaylistID}/items`,
    {
      method,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ uris: trackURIs })
    }
  );

  return response.session;
}

export async function replacePlaylistTracks(
  session: SpotifySession,
  playlistID: string,
  trackURIs: string[]
): Promise<SpotifySession> {
  let currentSession = await mutatePlaylistTracks(session, playlistID, "PUT", trackURIs.slice(0, 100));
  for (let batchStart = 100; batchStart < trackURIs.length; batchStart += 100) {
    currentSession = await mutatePlaylistTracks(
      currentSession,
      playlistID,
      "POST",
      trackURIs.slice(batchStart, batchStart + 100)
    );
  }

  return currentSession;
}
