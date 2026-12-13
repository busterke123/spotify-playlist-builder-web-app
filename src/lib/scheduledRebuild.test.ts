import { afterEach, describe, expect, test, vi } from "vitest";
import { formatReportNotification, runScheduledRebuild, sendNtfyNotification } from "./scheduledRebuild";
import { createSnapshotBackup } from "./storage";
import type { ConfigurationStoreSnapshot, PlaylistConfigurationDraft } from "./types";

function configuration(id: string, sourcePlaylistID: string, isArchived = false): PlaylistConfigurationDraft {
  return {
    id,
    name: `Mix ${id}`,
    targetPlaylistName: `Target ${id}`,
    targetPlaylistID: `target-${id}`,
    sourcePlaylists: [{ id: `s-${id}`, playlistName: "Source", playlistID: sourcePlaylistID }],
    targetTrackCount: 2,
    selectionMode: "random",
    isArchived
  };
}

function encode(snapshot: ConfigurationStoreSnapshot): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(createSnapshotBackup(snapshot))));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("scheduledRebuild", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("rebuilds active configurations, rotates the token and records history", async () => {
    const remote: ConfigurationStoreSnapshot = {
      configurations: [configuration("ok", "source"), configuration("broken", "missing"), configuration("old", "source", true)],
      rebuildHistoryByConfigurationID: {}
    };
    const playlistWrites: string[] = [];
    let writtenFile: ConfigurationStoreSnapshot | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "https://accounts.spotify.com/api/token") {
          return json({ access_token: "access-1", refresh_token: "refresh-2", expires_in: 3600 });
        }
        if (url.startsWith("https://api.github.com/repos/me/config/contents/")) {
          if (init?.method === "PUT") {
            const body = JSON.parse(String(init.body)) as { content: string };
            const text = new TextDecoder().decode(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0)));
            writtenFile = (JSON.parse(text) as { snapshot: ConfigurationStoreSnapshot }).snapshot;
            return json({ content: { sha: "sha-2" } });
          }
          return json({ content: encode(remote), sha: "sha-1", encoding: "base64" });
        }
        if (url.includes("/playlists/source/items")) {
          return json({
            items: [
              { is_local: false, item: { id: "t1", uri: "spotify:track:t1" } },
              { is_local: false, item: { id: "t2", uri: "spotify:track:t2" } },
              { is_local: false, item: { id: "t3", uri: "spotify:track:t3" } }
            ],
            next: null
          });
        }
        if (url.includes("/playlists/missing/items")) {
          return new Response("Not found", { status: 404 });
        }
        if (url.includes("/playlists/target-ok/items") && init?.method === "PUT") {
          playlistWrites.push(String(init.body));
          return json({ snapshot_id: "x" }, 201);
        }
        throw new Error(`Unexpected request ${url}`);
      })
    );

    const rotated: string[] = [];
    const secrets: string[] = [];
    const report = await runScheduledRebuild({
      configTarget: { owner: "me", repo: "config", path: "playlist-builder.json", token: "gh" },
      spotifyClientID: "client",
      spotifyRefreshToken: "refresh-1",
      dryRun: false,
      onRefreshTokenRotated: (token) => {
        rotated.push(token);
      },
      onSecretValue: (value) => secrets.push(value),
      log: () => undefined
    });

    expect(rotated).toEqual(["refresh-2"]);
    expect(secrets).toEqual(expect.arrayContaining(["refresh-1", "access-1", "refresh-2"]));
    expect(report.outcomes.map((outcome) => [outcome.configurationID, outcome.status, outcome.trackCount])).toEqual([
      ["ok", "succeeded", 2],
      ["broken", "failed", 0]
    ]);
    // Explains the likely cause without naming the playlist, since this message is logged.
    expect(report.outcomes[1].errorMessage).toContain("source playlist 1 (404)");
    expect(report.outcomes[1].errorMessage).not.toContain("Source");
    expect(playlistWrites).toHaveLength(1);
    expect(JSON.parse(playlistWrites[0]).uris).toHaveLength(2);
    expect(writtenFile).not.toBeNull();
    const history = writtenFile!.rebuildHistoryByConfigurationID;
    expect(history.ok[0].status).toBe("succeeded");
    expect(history.broken[0].status).toBe("failed");
    expect(writtenFile!.configurations).toHaveLength(3);
  });

  test("a dry run writes nothing", async () => {
    const remote: ConfigurationStoreSnapshot = {
      configurations: [configuration("ok", "source")],
      rebuildHistoryByConfigurationID: {}
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        throw new Error("Dry run must not write");
      }
      if (url === "https://accounts.spotify.com/api/token") {
        return json({ access_token: "access", expires_in: 3600 });
      }
      if (url.includes("api.github.com")) {
        return json({ content: encode(remote), sha: "sha-1", encoding: "base64" });
      }
      return json({
        items: [
          { is_local: false, item: { id: "t1", uri: "spotify:track:t1" } },
          { is_local: false, item: { id: "t2", uri: "spotify:track:t2" } }
        ],
        next: null
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const report = await runScheduledRebuild({
      configTarget: { owner: "me", repo: "config", path: "playlist-builder.json", token: "gh" },
      spotifyClientID: "client",
      spotifyRefreshToken: "refresh",
      dryRun: true,
      onRefreshTokenRotated: () => {
        throw new Error("Token was not rotated");
      },
      onSecretValue: () => undefined,
      log: () => undefined
    });

    expect(report.outcomes[0].status).toBe("previewed");
  });

  test("explains a rejected refresh token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 }))
    );
    await expect(
      runScheduledRebuild({
        configTarget: { owner: "me", repo: "config", path: "p.json", token: "gh" },
        spotifyClientID: "client",
        spotifyRefreshToken: "refresh",
        dryRun: false,
        onRefreshTokenRotated: () => undefined,
        onSecretValue: () => undefined,
        log: () => undefined
      })
    ).rejects.toThrow("Create a new automation token");
  });

  test("formats success and failure notifications", () => {
    const success = formatReportNotification({
      dryRun: false,
      historyError: null,
      outcomes: [
        { configurationID: "a", name: "Mix A", status: "succeeded", trackCount: 50, errorMessage: null },
        { configurationID: "b", name: "Mix B", status: "succeeded", trackCount: 25, errorMessage: null }
      ]
    });
    expect(success.title).toBe("Spotify playlist builder");
    expect(success.tags).toEqual(["headphones"]);
    expect(success.message).toBe("2 playlists updated");
    expect(success.priority).toBe(3);

    const failure = formatReportNotification({
      dryRun: false,
      historyError: null,
      outcomes: [
        { configurationID: "a", name: "Mix A", status: "succeeded", trackCount: 50, errorMessage: null },
        { configurationID: "b", name: "Mix B", status: "failed", trackCount: 0, errorMessage: "Boom" }
      ]
    });
    expect(failure.title).toBe("Spotify playlist rebuild failed");
    expect(failure.message).toBe("1 playlist updated\n✗ Mix B: Boom");
    expect(failure.priority).toBe(4);

    const preview = formatReportNotification({
      dryRun: true,
      historyError: null,
      outcomes: [{ configurationID: "a", name: "Mix A", status: "succeeded", trackCount: 50, errorMessage: null }]
    });
    expect(preview.title).toBe("Spotify playlist builder");
    expect(preview.message).toBe("1 playlist previewed (dry run)");
  });

  test("reminds to renew the automation token in its last two weeks", () => {
    const report = {
      dryRun: false,
      historyError: null,
      outcomes: [{ configurationID: "a", name: "Mix A", status: "succeeded" as const, trackCount: 50, errorMessage: null }]
    };

    const early = formatReportNotification(report, { expiresOn: "2027-06-12", daysLeft: 15 });
    expect(early.title).toBe("Spotify playlist builder");
    expect(early.message).toBe("1 playlist updated");

    const soon = formatReportNotification(report, { expiresOn: "2027-06-12", daysLeft: 6 });
    expect(soon.title).toBe("Spotify playlist builder: renew the automation token");
    expect(soon.message).toContain("1 playlist updated\nSpotify stops accepting the automation token in 6 days (2027-06-12).");
    expect(soon.priority).toBe(4);

    const failed = formatReportNotification(
      { ...report, outcomes: [{ ...report.outcomes[0], status: "failed", trackCount: 0, errorMessage: "Boom" }] },
      { expiresOn: "2027-06-12", daysLeft: 1 }
    );
    expect(failed.title).toBe("Spotify playlist rebuild failed");
    expect(failed.message).toContain("✗ Mix A: Boom\nSpotify stops accepting the automation token in 1 day");
  });

  test("publishes to ntfy with the JSON API", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await sendNtfyNotification(
      { server: "https://ntfy.sh/", topic: "secret-topic", clickURL: "https://example.com/run" },
      { title: "Café mix rebuilt", message: "ok", priority: 3, tags: ["headphones"] },
      fetchMock
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ntfy.sh");
    expect(JSON.parse(init.body)).toMatchObject({
      topic: "secret-topic",
      title: "Café mix rebuilt",
      click: "https://example.com/run"
    });
  });
});
