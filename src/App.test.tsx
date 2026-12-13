import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";

const sessionKey = "spotify-playlist-builder.spotify-session";
const snapshotKey = "spotify-playlist-builder.snapshot.v1";

function configuration(id: string, name: string, isArchived: boolean) {
  return {
    id,
    name,
    targetPlaylistName: `${name} target`,
    targetPlaylistID: `target-${id}`,
    sourcePlaylists: [{ id: `source-${id}`, playlistName: `${name} source`, playlistID: `source-${id}` }],
    targetTrackCount: 50,
    selectionMode: "random",
    isArchived
  };
}

function storeSession(): void {
  window.localStorage.setItem(
    sessionKey,
    JSON.stringify({
      accessToken: "access",
      refreshToken: "refresh",
      expiryDate: new Date(Date.now() + 3_600_000).toISOString(),
      scopeString: "playlist-modify-private"
    })
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("App", () => {
  test("asks for Spotify login when there is no session", async () => {
    render(<App />);
    expect(await screen.findByText("Connect Spotify to start")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect Spotify" })).toBeTruthy();
  });

  test("shows saved configurations and opens the editor, history and account panels", async () => {
    storeSession();
    window.localStorage.setItem(
      snapshotKey,
      JSON.stringify({
        configurations: [configuration("a", "Run - Techno", false), configuration("b", "Old mix", true)],
        rebuildHistoryByConfigurationID: {}
      })
    );
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Run - Techno")).toBeTruthy();
    expect(screen.getByText("Run - Techno source")).toBeTruthy();
    expect(screen.getByText("1 active")).toBeTruthy();
    expect(screen.getByText("1 archived")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Edit configuration" })).toBeTruthy();
    expect((screen.getByDisplayValue("Run - Techno") as HTMLInputElement).value).toBe("Run - Techno");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Edit configuration" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getByRole("heading", { name: "New configuration" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Fix before saving")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Confirmed rebuilds for this configuration will appear here.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));

    await user.click(screen.getByRole("button", { name: "Open settings" }));
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    await user.click(screen.getByText("GitHub sync"));
    expect(screen.getByRole("button", { name: "Connect GitHub sync" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));
  });

  test("asks before a backdrop tap throws away editor changes", async () => {
    storeSession();
    window.localStorage.setItem(
      snapshotKey,
      JSON.stringify({ configurations: [configuration("a", "Run - Techno", false)], rebuildHistoryByConfigurationID: {} })
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit configuration" });
    await user.type(within(dialog).getByLabelText("Configuration name"), "!");
    await user.click(dialog.parentElement as HTMLElement);

    expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?");
    expect(screen.getByRole("dialog", { name: "Edit configuration" })).toBeTruthy();
    expect(screen.getByDisplayValue("Run - Techno!")).toBeTruthy();
  });

  test("archiving from the editor and deleting from the archive", async () => {
    storeSession();
    window.localStorage.setItem(
      snapshotKey,
      JSON.stringify({ configurations: [configuration("a", "Run - Techno", false)], rebuildHistoryByConfigurationID: {} })
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(screen.getByText("1 archived")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText("0 archived")).toBeTruthy();
    const stored = JSON.parse(window.localStorage.getItem(snapshotKey) ?? "{}");
    expect(stored.configurations).toEqual([]);
    expect(Object.keys(stored.deletedConfigurationIDs)).toEqual(["a"]);
  });

  test("asks before closing settings while the GitHub connect choice is open", async () => {
    storeSession();
    window.localStorage.setItem(
      snapshotKey,
      JSON.stringify({ configurations: [configuration("a", "Run - Techno", false)], rebuildHistoryByConfigurationID: {} })
    );
    const remoteFile = JSON.stringify({
      version: 1,
      exportedAt: "2026-12-13T00:00:00.000Z",
      snapshot: { configurations: [configuration("r", "Remote", false)], rebuildHistoryByConfigurationID: {} }
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ content: btoa(remoteFile), sha: "abc", encoding: "base64" }), { status: 200 })
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Open settings" }));
    await user.click(screen.getByText("GitHub sync"));
    await user.type(screen.getByLabelText("Config repo"), "me/config");
    await user.type(screen.getByLabelText("GitHub token"), "github_pat_test");
    await user.click(screen.getByRole("button", { name: "Connect GitHub sync" }));
    expect(await screen.findByText("GitHub already has 1 configuration.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(confirm).toHaveBeenCalledWith("GitHub sync is not connected yet: choose which copy to keep first. Close anyway?");
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(window.localStorage.getItem("spotify-playlist-builder.github-sync.v1")).toBeNull();
  });

  test("shows errors above open modals", async () => {
    storeSession();
    window.localStorage.setItem(snapshotKey, "{\"configurations\":\"bad\"}");
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("could not be read");
    expect(alert.closest(".toast")).toBeTruthy();
  });

  test("restoring an archived configuration moves it to the active list", async () => {
    storeSession();
    window.localStorage.setItem(
      snapshotKey,
      JSON.stringify({
        configurations: [configuration("b", "Old mix", true)],
        rebuildHistoryByConfigurationID: {}
      })
    );
    const user = userEvent.setup();
    render(<App />);

    const archivedHeading = await screen.findByRole("heading", { name: "Archived" });
    const archivedPanel = archivedHeading.closest("section") as HTMLElement;
    await user.click(within(archivedPanel).getByRole("button", { name: "Restore" }));

    await waitFor(() => expect(screen.getByText("1 active")).toBeTruthy());
    expect(within(archivedPanel).getByText("Archived configurations will show up here.")).toBeTruthy();
  });
});
