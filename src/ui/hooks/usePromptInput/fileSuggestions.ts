/**
 * fileSuggestions.ts — `@` file-reference typeahead, extracted from
 * usePromptInput. Owns the token parser, the readdir-based matcher, and the
 * arrow/Enter selection state. The main hook only forwards arrow keys here
 * when a file token is active.
 */

import { useCallback, useMemo, useState } from "react";
import type { Key } from "ink";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { FileSuggestion } from "../../types.js";
import { MAX_FILE_SUGGESTIONS } from "./constants.js";

/**
 * Find the `@…` reference token the cursor is currently inside. A token runs
 * from the last whitespace before the cursor up to the cursor; it qualifies
 * only when it starts with `@`. Returns the token's start offset and the query
 * (everything after the `@`), or null when the cursor isn't on a reference.
 */
function findFileToken(value: string, cursor: number): { start: number; query: string } | null {
  let start = cursor;
  while (start > 0 && !/\s/.test(value[start - 1] ?? "")) start--;
  const token = value.slice(start, cursor);
  if (!token.startsWith("@")) return null;
  return { start, query: token.slice(1) };
}

/** List files/dirs matching a `@`-typeahead query, relative to `cwd`. */
function computeFileSuggestions(query: string, cwd: string): FileSuggestion[] {
  // Split the query into a directory part and a basename prefix:
  //   "src/ui/Inp" → dir "src/ui", prefix "Inp"
  //   "src/"       → dir "src",   prefix ""
  //   "Inp"        → dir ".",     prefix "Inp"
  const slash = query.lastIndexOf("/");
  const dirPart = slash >= 0 ? query.slice(0, slash) : "";
  const prefix = slash >= 0 ? query.slice(slash + 1) : query;
  const absDir = path.resolve(cwd, dirPart || ".");
  let entries: { name: string; isDirectory: boolean }[];
  try {
    entries = readdirSync(absDir, { withFileTypes: true }).map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory(),
    }));
  } catch {
    return [];
  }
  const lower = prefix.toLowerCase();
  return entries
    .filter((e) => !e.name.startsWith(".") || prefix.startsWith("."))
    .filter((e) => e.name.toLowerCase().startsWith(lower))
    .sort((a, b) => {
      // Directories first, then alphabetical.
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_FILE_SUGGESTIONS)
    .map((e) => {
      const rel = dirPart ? `${dirPart}/${e.name}` : e.name;
      return {
        path: e.isDirectory ? `${rel}/` : rel,
        isDirectory: e.isDirectory,
      };
    });
}

export interface FileSuggestionsApi {
  showFileSuggestions: boolean;
  fileSuggestions: FileSuggestion[];
  /** Handle ↑/↓/Enter/Tab for the file list. Returns false to fall through. */
  handleKey: (input: string, key: Key) => boolean;
}

export function useFileSuggestions(params: {
  inputValue: string;
  cursorPos: number;
  cwd: string | undefined;
  setValueAndCursor: (next: string, cursorAt: number) => void;
}): FileSuggestionsApi {
  const { inputValue, cursorPos, cwd, setValueAndCursor } = params;
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);

  // `@` file-reference typeahead. Recomputed whenever the buffer or cursor
  // moves; a fresh readdir per keystroke is cheap for a local CLI.
  const fileToken = useMemo(() => findFileToken(inputValue, cursorPos), [inputValue, cursorPos]);
  const fileSuggestionsRaw = useMemo(() => {
    if (!fileToken) return [];
    return computeFileSuggestions(fileToken.query, cwd ?? process.cwd());
  }, [fileToken, cwd]);
  const showFileSuggestions = fileSuggestionsRaw.length > 0;

  const acceptFileSuggestion = useCallback(
    (suggestion: FileSuggestion) => {
      if (!fileToken) return;
      const before = inputValue.slice(0, fileToken.start);
      const after = inputValue.slice(cursorPos);
      const inserted = `@${suggestion.path}`;
      const next = before + inserted + after;
      // Cursor lands right after the inserted reference. Directories keep their
      // trailing "/" so the palette stays open and the user can drill down.
      setValueAndCursor(next, before.length + inserted.length);
    },
    [fileToken, inputValue, cursorPos, setValueAndCursor],
  );

  const handleKey = useCallback(
    (_input: string, key: Key): boolean => {
      if (!showFileSuggestions) return false;
      if (key.upArrow) {
        setSelectedFileIndex((prev) => (prev <= 0 ? fileSuggestionsRaw.length - 1 : prev - 1));
        return true;
      }
      if (key.downArrow) {
        setSelectedFileIndex((prev) => (prev >= fileSuggestionsRaw.length - 1 ? 0 : prev + 1));
        return true;
      }
      if (key.return || key.tab) {
        const selected = fileSuggestionsRaw[selectedFileIndex] ?? fileSuggestionsRaw[0];
        if (selected) {
          acceptFileSuggestion(selected);
          setSelectedFileIndex(0);
          return true;
        }
      }
      // fall through: printable keys / backspace edit the query and re-filter
      return false;
    },
    [showFileSuggestions, fileSuggestionsRaw, selectedFileIndex, acceptFileSuggestion],
  );

  const fileSuggestions = useMemo(() => {
    if (!showFileSuggestions) {
      if (selectedFileIndex !== 0) setSelectedFileIndex(0);
      return [];
    }
    const clamped = selectedFileIndex >= fileSuggestionsRaw.length ? 0 : selectedFileIndex;
    return fileSuggestionsRaw.map((item, i) => ({ ...item, isSelected: i === clamped }));
  }, [showFileSuggestions, fileSuggestionsRaw, selectedFileIndex]);

  return { showFileSuggestions, fileSuggestions, handleKey };
}
