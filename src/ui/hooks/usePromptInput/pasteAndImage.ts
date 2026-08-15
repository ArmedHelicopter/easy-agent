/**
 * pasteAndImage.ts — paste + clipboard-image handling, extracted from
 * usePromptInput. Two pieces:
 *
 *  - `usePasteState`: the in-memory paste registry (refs) + `expandPastes`.
 *    Must be created *before* useTextInput because `handleSubmit` (which lives
 *    in queue.ts) needs `expandPastes`/`pasteMapRef` to splice blobs back in.
 *  - `usePasteAndImage`: the bracketed-paste channel + image attach/clipboard
 *    helpers, which need the line editor and so are created *after* it.
 */

import { useCallback, useRef } from "react";
import type { MutableRefObject } from "react";
import { usePaste } from "ink";
import path from "node:path";
import { rm } from "node:fs/promises";
import { readClipboardImage } from "../../utils/screenshotClipboard.js";
import { parsePastedImagePath, readImageAsBlock } from "../../../tools/imageUtils.js";
import { addPastedImage, imageRefToken } from "../../../core/pastedImages.js";
import type { ImageBlock } from "../../../types/message.js";
import { isLargePaste } from "./constants.js";

export interface PasteState {
  pasteMapRef: MutableRefObject<Map<number, string>>;
  pasteCounterRef: MutableRefObject<number>;
  clipboardBusyRef: MutableRefObject<boolean>;
  expandPastes: (text: string) => string;
}

export function usePasteState(): PasteState {
  // Large-paste handling: a big pasted blob is replaced in the buffer by a
  // compact `[Pasted text #N +M lines]` token (so it doesn't flood the input);
  // the real content is stashed here and spliced back in at submit time.
  const pasteMapRef = useRef<Map<number, string>>(new Map());
  const pasteCounterRef = useRef(0);
  // Guards against re-entrant clipboard reads while one is still in flight.
  const clipboardBusyRef = useRef(false);

  const expandPastes = useCallback((text: string): string => {
    if (pasteMapRef.current.size === 0) return text;
    return text.replace(/\[Pasted text #(\d+) \+\d+ lines\]/g, (m, n) => {
      const stored = pasteMapRef.current.get(Number(n));
      return stored ?? m;
    });
  }, []);

  return { pasteMapRef, pasteCounterRef, clipboardBusyRef, expandPastes };
}

export interface PasteAndImageApi {
  grabClipboardImage: (at: number, snapshot: string) => void;
  attachImageFromPath: (absPath: string, at: number, snapshot: string) => void;
  handleLargePaste: (text: string) => void;
}

export function usePasteAndImage(params: {
  inputValue: string;
  cursorPos: number;
  setValueAndCursor: (next: string, cursorAt: number) => void;
  pasteMapRef: MutableRefObject<Map<number, string>>;
  pasteCounterRef: MutableRefObject<number>;
  clipboardBusyRef: MutableRefObject<boolean>;
  onNotice:
    | ((notice: { tone: "info" | "error"; title: string; body: string }) => void)
    | undefined;
  hasCommandPanel: boolean | undefined;
  hasTranscript: boolean | undefined;
  hasPermissionPrompt: boolean;
  hasQuestionPrompt: boolean | undefined;
  hasResumePicker: boolean | undefined;
}): PasteAndImageApi {
  const {
    inputValue,
    cursorPos,
    setValueAndCursor,
    pasteMapRef,
    pasteCounterRef,
    clipboardBusyRef,
    onNotice,
    hasCommandPanel,
    hasTranscript,
    hasPermissionPrompt,
    hasQuestionPrompt,
    hasResumePicker,
  } = params;

  // Splice `token` into a captured `snapshot` at offset `at`. Used by the async
  // image paths (clipboard read / file read) where the live input value isn't
  // reachable from the resolved closure — we capture at insert-request time.
  const spliceTokenInto = useCallback(
    (at: number, snapshot: string, token: string) => {
      const before = snapshot.slice(0, at);
      const after = snapshot.slice(at);
      setValueAndCursor(before + token + after, before.length + token.length);
    },
    [setValueAndCursor],
  );

  // Stash a decoded image in the in-memory registry and drop a compact
  // `[Image #N]` chip into the editor — never a raw temp path. The bytes are
  // expanded into a real image block at submit time. Matches Claude Code's
  // pasted-image model and avoids the workspace allowed-roots check entirely.
  const attachImageBlock = useCallback(
    (
      img: { block: ImageBlock; mediaType: string; bytes: number },
      at: number,
      snapshot: string,
      filename: string,
    ) => {
      const id = addPastedImage({
        block: img.block,
        mediaType: img.mediaType,
        bytes: img.bytes,
        filename,
      });
      spliceTokenInto(at, snapshot, `${imageRefToken(id)} `);
      onNotice?.({
        tone: "info",
        title: "Image",
        body: `${filename} attached — press Enter to send.`,
      });
    },
    [spliceTokenInto, onNotice],
  );

  // Read an image *file* (pasted path) into the registry and chip it in.
  const attachImageFromPath = useCallback(
    (absPath: string, at: number, snapshot: string) => {
      void readImageAsBlock(absPath)
        .then((img) => {
          if (img.ok) {
            attachImageBlock(img, at, snapshot, path.basename(absPath));
          } else {
            onNotice?.({ tone: "error", title: "Image", body: img.error });
          }
        })
        .catch((err: unknown) => {
          onNotice?.({
            tone: "error",
            title: "Image",
            body: err instanceof Error ? err.message : String(err),
          });
        });
    },
    [attachImageBlock, onNotice],
  );

  // Pull an image off the system clipboard into the registry and chip it in.
  // Guarded against re-entrancy because the clipboard read is async
  // (osascript / pngpaste). The temp file is read then deleted — the bytes
  // live only in memory, so nothing leaks an unreadable path into the prompt.
  const grabClipboardImage = useCallback(
    (at: number, snapshot: string) => {
      if (clipboardBusyRef.current) return;
      clipboardBusyRef.current = true;
      onNotice?.({ tone: "info", title: "Clipboard", body: "Reading image from clipboard…" });
      void readClipboardImage()
        .then(async (res) => {
          if (!res.ok) {
            onNotice?.({ tone: "error", title: "Clipboard", body: res.error });
            return;
          }
          const img = await readImageAsBlock(res.path);
          void rm(res.path, { force: true }).catch(() => {});
          if (img.ok) {
            attachImageBlock(img, at, snapshot, "Pasted image");
          } else {
            onNotice?.({ tone: "error", title: "Clipboard", body: img.error });
          }
        })
        .catch((err: unknown) => {
          onNotice?.({
            tone: "error",
            title: "Clipboard",
            body: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          clipboardBusyRef.current = false;
        });
    },
    [clipboardBusyRef, onNotice, attachImageBlock],
  );

  // Fold a big pasted blob into a `[Pasted text #N +M lines]` placeholder.
  const handleLargePaste = useCallback(
    (text: string) => {
      const lineCount = text.split("\n").length;
      const id = ++pasteCounterRef.current;
      pasteMapRef.current.set(id, text);
      spliceTokenInto(cursorPos, inputValue, `[Pasted text #${id} +${lineCount} lines]`);
    },
    [pasteCounterRef, pasteMapRef, spliceTokenInto, cursorPos, inputValue],
  );

  // Bracketed-paste channel (Ink enables `\x1b[?2004h` while this is active).
  // This is the path that makes Cmd+V work on macOS: the terminal owns Cmd+V
  // and never lets it reach useInput, but it *does* forward the paste here.
  // Crucially, pasting a clipboard *image* with Cmd+V yields an EMPTY bracketed
  // paste (the terminal can't serialize the bitmap as text), which we treat as
  // "go read the image off the clipboard" — exactly how Claude Code does it.
  usePaste((text: string) => {
    // Overlays own the keyboard; don't leak pastes into the hidden buffer.
    if (
      hasCommandPanel ||
      hasTranscript ||
      hasPermissionPrompt ||
      hasQuestionPrompt ||
      hasResumePicker
    ) {
      return;
    }

    // Empty paste = Cmd+V of a clipboard image (macOS). Grab it from the OS.
    if (text.length === 0) {
      if (process.platform === "darwin") grabClipboardImage(cursorPos, inputValue);
      return;
    }

    // Pasted an image *file* path (e.g. copied from Finder) → read it into the
    // registry and drop an `[Image #N]` chip (not the raw path).
    const imgPath = parsePastedImagePath(text);
    if (imgPath) {
      attachImageFromPath(imgPath, cursorPos, inputValue);
      return;
    }

    // Large paste → reference placeholder; real text is spliced back at submit.
    if (isLargePaste(text)) {
      handleLargePaste(text);
      return;
    }

    // Ordinary paste → insert verbatim at the caret.
    spliceTokenInto(cursorPos, inputValue, text);
  });

  return { grabClipboardImage, attachImageFromPath, handleLargePaste };
}
