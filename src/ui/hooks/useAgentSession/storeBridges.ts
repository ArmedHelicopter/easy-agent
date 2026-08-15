/**
 * storeBridges.ts — the global-store subscriptions extracted from
 * useAgentSession. Each effect mirrors a store into local React state so the
 * UI re-renders when the store fires (todo/task panels, in-flight tool cards,
 * background-agent bar). Behavior is unchanged from the pre-split hook.
 */

import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ToolCallInfo } from "../../types.js";
import { getTodos, subscribeTodos } from "../../../state/todoStore.js";
import type { TodoItem } from "../../../types/todo.js";
import { getTaskListId, listTasks, subscribeTasks } from "../../../state/taskStore.js";
import type { Task } from "../../../types/task.js";
import { getTaskMode, subscribeTaskMode, type TaskMode } from "../../../state/taskModeStore.js";
import { subscribeSubAgentProgress } from "../../../state/subAgentProgressStore.js";
import { subscribeBashProgress } from "../../../state/bashProgressStore.js";
import { subscribeToolStatus } from "../../../state/toolStatusStore.js";
import {
  getAllAsyncAgents,
  subscribeAsyncAgents,
  type AsyncAgentEntry,
} from "../../../state/asyncAgentStore.js";

export interface StoreBridgesParams {
  sessionIdRef: MutableRefObject<string>;
  setTodosState: Dispatch<SetStateAction<TodoItem[]>>;
  setTasksState: Dispatch<SetStateAction<Task[]>>;
  setTaskModeState: Dispatch<SetStateAction<TaskMode>>;
  setToolCalls: Dispatch<SetStateAction<ToolCallInfo[]>>;
  setAsyncAgents: Dispatch<SetStateAction<AsyncAgentEntry[]>>;
}

export function useStoreBridges({
  sessionIdRef,
  setTodosState,
  setTasksState,
  setTaskModeState,
  setToolCalls,
  setAsyncAgents,
}: StoreBridgesParams): void {
  // Subscribe to TodoWrite updates. The store is global (mirrors source's
  // `appState.todos` map), so we filter by our own sessionId. When the
  // session is restored or cleared we also re-pull the snapshot.
  useEffect(() => {
    setTodosState(getTodos(sessionIdRef.current));
    const unsubscribe = subscribeTodos((sid, next) => {
      if (sid === sessionIdRef.current) {
        setTodosState(next);
      }
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to Task V2 updates. Tasks live on disk, so on mount we do
  // one full listTasks to populate the initial view, then refresh every
  // time the store fires a change event for our task list id.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const taskListId = getTaskListId(sessionIdRef.current);
      try {
        const list = await listTasks(taskListId);
        if (!cancelled) setTasksState(list);
      } catch {
        // Ignore transient read errors — a future mutation will trigger
        // another refresh that can succeed.
      }
    };
    void refresh();
    const unsubscribe = subscribeTasks((taskListId) => {
      if (taskListId === getTaskListId(sessionIdRef.current)) {
        void refresh();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror the global task-mode store into local state so React re-renders
  // when the user flips `/tasks task|todo`.
  useEffect(() => {
    setTaskModeState(getTaskMode());
    return subscribeTaskMode((mode) => setTaskModeState(mode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror sub-agent progress into the matching ToolCallInfo card (by tool_use id).
  useEffect(() => {
    const unsubscribe = subscribeSubAgentProgress((toolUseId, snapshot) => {
      setToolCalls((prev) =>
        prev.map((tc) => {
          if (tc.id !== toolUseId) return tc;
          if (snapshot === null) {
            const { subAgentProgress: _drop, ...rest } = tc;
            return rest;
          }
          return { ...tc, subAgentProgress: snapshot };
        }),
      );
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror live Bash output into the matching card.
  useEffect(() => {
    const unsubscribe = subscribeBashProgress((toolUseId, snapshot) => {
      setToolCalls((prev) =>
        prev.map((tc) => {
          if (tc.id !== toolUseId) return tc;
          if (snapshot === null) {
            const { bashProgress: _drop, ...rest } = tc;
            return rest;
          }
          return { ...tc, bashProgress: snapshot };
        }),
      );
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror the live execution phase into the matching card.
  useEffect(() => {
    const unsubscribe = subscribeToolStatus((toolUseId, status) => {
      setToolCalls((prev) =>
        prev.map((tc) => {
          if (tc.id !== toolUseId) return tc;
          if (status === null) {
            const { status: _drop, ...rest } = tc;
            return rest;
          }
          return { ...tc, status };
        }),
      );
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stage 20: subscribe to the async-agent store; re-snapshot on every event.
  useEffect(() => {
    const unsubscribe = subscribeAsyncAgents(() => {
      setAsyncAgents(getAllAsyncAgents());
    });
    setAsyncAgents(getAllAsyncAgents());
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
