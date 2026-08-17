/**
 * toolContext.ts — the ToolContext bridge handed to the QueryEngine, extracted
 * from useAgentSession. `sessionId` is exposed as a live getter so tools always
 * see the current sessionIdRef value: during /resume the ref is mutated *after*
 * the hook memoizes the toolContext, and a baked-in value would silently route
 * TodoWrite writes to the old (orphan) key. The AskUserQuestion bridge surfaces
 * questions to the UI and returns a promise resolved by `resolveQuestion`.
 */

import { useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type {
  ToolContext,
  UserQuestionRequest,
  UserQuestionResponse,
} from "../../../tools/Tool.js";
import { getSessionScientificState } from "../../../services/scientific/sessionState.js";

export interface ToolContextBridgeParams {
  sessionIdRef: MutableRefObject<string>;
  setSpinnerLabel: Dispatch<SetStateAction<string>>;
  setQuestionPrompt: Dispatch<SetStateAction<UserQuestionRequest | null>>;
  questionResolverRef: MutableRefObject<((response: UserQuestionResponse | null) => void) | null>;
}

export function useToolContextBridge({
  sessionIdRef,
  setSpinnerLabel,
  setQuestionPrompt,
  questionResolverRef,
}: ToolContextBridgeParams): ToolContext {
  return useMemo<ToolContext>(
    () => ({
      cwd: process.cwd(),
      get sessionId() {
        return sessionIdRef.current;
      },
      get sessionScientificState() {
        return getSessionScientificState(sessionIdRef.current);
      },
      // AskUserQuestion bridge: surface the questions to the UI and return a
      // promise resolved by `resolveQuestion` once the user picks (or null on
      // cancel). setState and the resolver ref are stable, so an empty dep
      // array is safe.
      requestUserQuestion: (request: UserQuestionRequest) => {
        setSpinnerLabel("Waiting for your answer");
        setQuestionPrompt(request);
        return new Promise<UserQuestionResponse | null>((resolve) => {
          questionResolverRef.current = resolve;
        });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
}
