import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import type { PlaylistConfigurationDraft, PlaylistSummary } from "../lib/types";
import { ConfigurationEditor } from "./ConfigurationEditor";

const playlists: PlaylistSummary[] = [
  { id: "own", name: "My mix", ownerDisplayName: "Me", trackCount: 40, isPublic: false, isOwnOrCollaborative: true },
  { id: "followed", name: "Top hits", ownerDisplayName: "Spotify", trackCount: null, isPublic: true, isOwnOrCollaborative: false },
  { id: "friend", name: "Road trip", ownerDisplayName: "Sam", trackCount: 12, isPublic: true, isOwnOrCollaborative: false }
];

const configuration: PlaylistConfigurationDraft = {
  id: "c1",
  name: "Weekly",
  targetPlaylistName: "",
  targetPlaylistID: "",
  sourcePlaylists: [{ id: "s1", playlistName: "Top hits", playlistID: "followed" }],
  targetTrackCount: 25,
  selectionMode: "random",
  isArchived: false
};

function renderEditor() {
  return render(
    <ConfigurationEditor
      configuration={configuration}
      isExisting
      playlistCache={playlists}
      onLoadPlaylists={vi.fn().mockResolvedValue(playlists)}
      onCreatePlaylist={vi.fn()}
      onSave={vi.fn()}
      onArchive={vi.fn()}
      onClose={vi.fn()}
      onError={vi.fn()}
    />
  );
}

describe("ConfigurationEditor", () => {
  test("warns about a followed source playlist", () => {
    renderEditor();
    expect(screen.getByText(/You only follow this playlist/)).toBeTruthy();
  });

  test("only offers playlists you own or collaborate on as the target", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: "Choose target playlist" }));
    const picker = within(screen.getByRole("dialog", { name: "Choose target playlist" }));

    const followedRow = picker.getByRole("button", { name: /Road trip/ });
    expect(followedRow.hasAttribute("disabled")).toBe(true);
    expect(followedRow.textContent).toContain("You only follow this playlist");
    expect(picker.getByRole("button", { name: /My mix/ }).hasAttribute("disabled")).toBe(false);
  });

  test("marks followed playlists in the source picker", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: "Add source playlists" }));
    const picker = within(screen.getByRole("dialog", { name: "Choose source playlists" }));

    const followedRow = picker.getByRole("button", { name: /Top hits/ });
    expect(followedRow.hasAttribute("disabled")).toBe(false);
    expect(followedRow.className).toContain("picker-row--warning");
    expect(followedRow.textContent).toContain("Spotify · followed");
    expect(picker.getByRole("button", { name: /Road trip/ }).textContent).toContain("Sam · 12 tracks · followed");
    expect(picker.getByRole("button", { name: /My mix/ }).textContent).toContain("Me · 40 tracks");
  });
});
