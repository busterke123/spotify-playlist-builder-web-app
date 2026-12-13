import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import type { PlaylistConfigurationDraft, PlaylistSummary } from "../lib/types";
import { ConfigurationEditor } from "./ConfigurationEditor";

const playlists: PlaylistSummary[] = [
  { id: "own", name: "My mix", ownerDisplayName: "Me", trackCount: 40, isPublic: false, isOwnOrCollaborative: true },
  { id: "followed", name: "Top hits", ownerDisplayName: "Spotify", trackCount: null, isPublic: true, isOwnOrCollaborative: false }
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
    await userEvent.click(screen.getByRole("button", { name: "Browse Spotify playlists" }));

    expect(screen.getByRole("button", { name: /Top hits/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /My mix/ }).hasAttribute("disabled")).toBe(false);
  });
});
