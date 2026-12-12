import { beforeEach, describe, expect, test, vi } from "vitest";
import { completeSpotifyLoginIfPresent, ensureValidSession, storeSession } from "./spotifyAuth";
import type { SpotifySession } from "./types";

function makeSession(): SpotifySession {
  return {
    accessToken: "old-access-token",
    refreshToken: "refresh-token",
    expiryDate: new Date(0).toISOString(),
    scopeString: "playlist-read-private"
  };
}

describe("spotifyAuth", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("VITE_SPOTIFY_CLIENT_ID", "test-client-id");
  });

  test("clears the stored session when Spotify rejects refresh with invalid_grant", async () => {
    const session = makeSession();
    storeSession(session);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        text: vi.fn().mockResolvedValue('{"error":"invalid_grant","error_description":"Refresh token expired"}'),
        statusText: "Bad Request"
      })
    );

    await expect(ensureValidSession(session)).rejects.toThrow(
      "Spotify session expired. Connect Spotify again."
    );

    expect(window.localStorage.getItem("spotify-playlist-builder.spotify-session")).toBeNull();
  });

  test("stores the refreshed session when token refresh succeeds", async () => {
    const session = makeSession();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: "new-access-token",
          expires_in: 3600
        })
      })
    );

    const refreshed = await ensureValidSession(session);

    expect(refreshed.accessToken).toBe("new-access-token");
    expect(refreshed.refreshToken).toBe("refresh-token");
    expect(window.localStorage.getItem("spotify-playlist-builder.spotify-session")).toContain(
      "new-access-token"
    );
  });

  test("an automation login returns the refresh token without storing a browser session", async () => {
    window.sessionStorage.setItem(
      "spotify-playlist-builder.auth-state",
      JSON.stringify({ state: "abc", codeVerifier: "verifier", purpose: "automation" })
    );
    window.history.replaceState({}, "", "/?code=auth-code&state=abc");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "automation-refresh", expires_in: 3600 })
      })
    );

    const result = await completeSpotifyLoginIfPresent();

    expect(result).toEqual({ type: "automation", refreshToken: "automation-refresh" });
    expect(window.localStorage.getItem("spotify-playlist-builder.spotify-session")).toBeNull();
    expect(window.location.search).toBe("");
  });
});
