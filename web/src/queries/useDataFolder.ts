import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

/** Where the analyst's data lives. The location is an at-boot decision, so it
 * is read before login and is not a settings row. */
export interface DataFolderStatus {
  /** False while the analyst has not chosen a location yet (first run). */
  decided: boolean;
  /** The folder the server would use right now. */
  path: string;
  /** The recommended folder (the OS default directory). */
  default_path: string;
  /**
   * The folder the pointer names when it no longer exists, so the picker can
   * say which one is gone before the analyst chooses again. Null when the
   * pointer is healthy or absent.
   */
  missing_path: string | null;
}

/** The result of deciding: the status plus the cloud client syncing the
 * chosen folder, when there is one (S6). */
export interface DataFolderDecision extends DataFolderStatus {
  synced_client: string | null;
}

/** Read the current data folder and whether the choice is still open. */
export function useDataFolder() {
  return useQuery({
    queryKey: ["data-folder"],
    queryFn: () => api.get<DataFolderStatus>("/api/data-folder"),
  });
}

/** Decide the data folder. Only valid while it is still undecided; the server
 * answers 409 `already_decided` afterwards. */
export function useChooseDataFolder() {
  return useMutation({
    mutationFn: (path: string) =>
      api.put<DataFolderDecision>("/api/data-folder", { path }),
  });
}

/** The outcome of moving an already-decided data folder to a new location.
 *
 * `previous_path` is the source folder, left in place as the backup (S3);
 * `verified_rows` is the per-table count the server compared before rewriting
 * the pointer (S4). */
export interface DataFolderMoveResult {
  path: string;
  previous_path: string;
  default_path: string;
  verified_rows: Record<string, number>;
}

/** Move the data folder (the Ajustes section, S1). Only valid once a folder is
 * decided; the server answers 409 `not_decided` otherwise. The change applies
 * on the next boot, so the caller must offer a restart afterwards (S7). */
export function useMoveDataFolder() {
  return useMutation({
    mutationFn: (path: string) =>
      api.post<DataFolderMoveResult>("/api/data-folder/move", { path }),
  });
}
