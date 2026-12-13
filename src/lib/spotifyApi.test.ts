import { afterEach, describe, expect, test, vi } from "vitest";
import { SpotifyRequestError, createPlaylist, fetchCurrentUserPlaylists, fetchPlaylistTracks } from "./spotifyApi";
import type { SpotifySession } from "./types";

function makeSession(): SpotifySession {
  return {
    accessToken: "access",
    refreshToken: "refresh",
    expiryDate: new Date(Date.now() + 3_600_000).toISOString(),
    scopeString: "playlist-modify-private"
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

describe("spotifyApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("creates playlists with POST /me/playlists", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://api.spotify.com/v1/me/playlists");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ name: "Weekly mix", public: false });
      return json({ id: "new", name: "Weekly mix", public: false, owner: { display_name: "Me" }, items: { total: 0 } }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { playlist } = await createPlaylist(makeSession(), " Weekly mix ");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(playlist).toEqual({
      id: "new",
      name: "Weekly mix",
      ownerDisplayName: "Me",
      trackCount: 0,
      isPublic: false,
      isOwnOrCollaborative: true
    });
  });

  test("lists playlists with item counts in the old and new shape and marks followed ones", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://api.spotify.com/v1/me") {
          return json({ id: "me" });
        }
        return json({
          items: [
            { id: "own", name: "B own", owner: { id: "me", display_name: "Me" }, items: { total: 12 } },
            { id: "legacy", name: "A legacy", owner: { id: "me", display_name: "Me" }, tracks: { total: 7 } },
            { id: "collab", name: "C collab", owner: { id: "friend" }, collaborative: true, items: { total: 3 } },
            { id: "followed", name: "D followed", owner: { id: "spotify", display_name: "Spotify" } }
          ],
          next: null
        });
      })
    );

    const { playlists } = await fetchCurrentUserPlaylists(makeSession());

    expect(playlists.map((playlist) => [playlist.id, playlist.trackCount, playlist.isOwnOrCollaborative])).toEqual([
      ["legacy", 7, true],
      ["own", 12, true],
      ["collab", 3, true],
      ["followed", null, false]
    ]);
  });

  test("does not retry when the Spotify quota is used up", async () => {
    const fetchMock = vi.fn(async () =>
      json({ error: { status: 429, message: "Quota exceeded" }, reason: "QUOTA_EXCEEDED" }, 429, { "Retry-After": "1" })
    );
    vi.stubGlobal("fetch", fetchMock);

    const error = await fetchPlaylistTracks(makeSession(), "source").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SpotifyRequestError);
    expect((error as SpotifyRequestError).status).toBe(429);
    expect((error as Error).message).toContain("quota");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("gives up instead of waiting for a long Retry-After", async () => {
    const fetchMock = vi.fn(async () => new Response("Too many requests", { status: 429, headers: { "Retry-After": "3600" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPlaylistTracks(makeSession(), "source")).rejects.toThrow("Spotify request failed (429)");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
