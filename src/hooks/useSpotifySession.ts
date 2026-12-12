import { useCallback, useEffect, useState } from "react";
import { clearStoredSession, completeSpotifyLoginIfPresent, loadStoredSession, storeSession } from "../lib/spotifyAuth";
import type { SpotifySession } from "../lib/types";

/**
 * The browser's Spotify session: restores it from storage, completes a PKCE redirect on
 * load, and keeps storage in step with every token refresh. An automation login returns
 * a refresh token that is shown once and never stored.
 */
export function useSpotifySession(onError: (message: string) => void) {
  const [session, setSession] = useState<SpotifySession | null>(() => loadStoredSession());
  const [isResolvingSession, setIsResolvingSession] = useState(true);
  const [automationToken, setAutomationToken] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const loginResult = await completeSpotifyLoginIfPresent();
        if (loginResult?.type === "session") {
          setSession(loginResult.session);
        } else if (loginResult?.type === "automation") {
          setAutomationToken(loginResult.refreshToken);
        }
      } catch (error) {
        onError(error instanceof Error ? error.message : "Spotify sign-in failed.");
      } finally {
        setIsResolvingSession(false);
      }
    })();
    // Run once on mount.
  }, []);

  const updateSession = useCallback((next: SpotifySession) => {
    setSession(next);
    storeSession(next);
  }, []);

  const signOut = useCallback(() => {
    clearStoredSession();
    setSession(null);
  }, []);

  const clearAutomationToken = useCallback(() => setAutomationToken(null), []);

  return { session, isResolvingSession, updateSession, signOut, automationToken, clearAutomationToken };
}
