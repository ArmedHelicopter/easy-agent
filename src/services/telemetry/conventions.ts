/**
 * OpenInference & OpenTelemetry Semantic Conventions for AI Agents & LLM Applications.
 */

export const SemanticAttributes = {
  // OpenInference Span Kind
  OPENINFERENCE_SPAN_KIND: "openinference.span.kind",

  // Session & Agent Context
  SESSION_ID: "session.id",
  USER_ID: "user.id",
  AGENT_NAME: "agent.name",
  AGENT_MODEL: "agent.model",
  AGENT_ISOLATION: "agent.isolation",
  AGENT_RUN_MODE: "agent.run_mode",
  TURN_INDEX: "turn.index",

  // LLM Invocation & Token Usage
  LLM_MODEL_NAME: "llm.model_name",
  LLM_PROVIDER_NAME: "llm.provider_name",
  LLM_INVOCATION_PARAMETERS: "llm.invocation_parameters",
  LLM_INPUT_MESSAGES: "llm.input_messages",
  LLM_OUTPUT_MESSAGES: "llm.output_messages",
  LLM_TOKEN_COUNT_PROMPT: "llm.token_count.prompt",
  LLM_TOKEN_COUNT_COMPLETION: "llm.token_count.completion",
  LLM_TOKEN_COUNT_CACHE_READ: "llm.token_count.cache_read",
  LLM_TOKEN_COUNT_CACHE_CREATION: "llm.token_count.cache_creation",
  LLM_TOKEN_COUNT_TOTAL: "llm.token_count.total",

  // Tool Execution
  TOOL_NAME: "tool.name",
  TOOL_DESCRIPTION: "tool.description",
  TOOL_PARAMETERS: "tool.parameters",
  TOOL_OUTPUT: "tool.output",
  TOOL_IS_ERROR: "tool.is_error",

  // Subagent Coordination & Teams
  SUBAGENT_ID: "subagent.id",
  SUBAGENT_TYPE: "subagent.type",
  SUBAGENT_STATUS: "subagent.status",
  TEAM_NAME: "team.name",
  TEAMMATE_NAME: "teammate.name",

  // Exceptions & Errors
  ERROR_TYPE: "error.type",
  ERROR_MESSAGE: "error.message",
  ERROR_STACK: "error.stack",
} as const;

export type SemanticAttributeKey =
  (typeof SemanticAttributes)[keyof typeof SemanticAttributes];

/**
 * Format LLM invocation parameters as JSON string.
 */
export function formatInvocationParameters(params: Record<string, unknown>): string {
  try {
    return JSON.stringify(params);
  } catch {
    return "{}";
  }
}

/**
 * Format tool parameters as JSON string safely.
 */
export function formatToolParameters(params: unknown): string {
  if (params === undefined || params === null) {
    return "{}";
  }
  if (typeof params === "string") {
    return params;
  }
  try {
    return JSON.stringify(params);
  } catch {
    return String(params);
  }
}

/**
 * Format tool output as string safely.
 */
export function formatToolOutput(output: unknown): string {
  if (output === undefined || output === null) {
    return "";
  }
  if (typeof output === "string") {
    return output;
  }
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}
