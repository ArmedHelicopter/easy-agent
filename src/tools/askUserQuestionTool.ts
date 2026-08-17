/**
 * AskUserQuestion — let the model put a structured multiple-choice question
 * to the user instead of guessing or rattling off options in prose.
 *
 * The interaction model mirrors Claude Code's AskUserQuestionTool: the tool
 * itself does no I/O of its own — it hands the questions to the frontend via
 * `context.requestUserQuestion`, which renders an interactive selector and
 * resolves with the user's choices. The tool then formats those answers back
 * to the model. If there's no interactive frontend (headless / pipe mode) the
 * callback is absent and we return a clear error so the model falls back to
 * asking inline.
 *
 * Reference: claude-code-source-code/src/tools/AskUserQuestionTool/
 *   AskUserQuestionTool.tsx (schema: questions[].{question,header,options,
 *   multiSelect}; result: "User has answered your questions: …").
 */
import { z } from "zod";
import type { Tool, ToolContext, ToolResult, UserQuestion } from "./Tool.js";
import { parseToolInput } from "./validation.js";

const HEADER_MAX = 12;

export const AskUserQuestionInputSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1, "question is required"),
        header: z.string().min(1, "header is required"),
        options: z
          .array(
            z.object({
              label: z.string().min(1, "label is required"),
              description: z.string().optional(),
            }),
          )
          .min(2, "must have at least 2 options")
          .max(4, "must have at most 4 options"),
        multiSelect: z.boolean().optional(),
      }),
    )
    .min(1, "questions must be a non-empty array (1-4 questions)")
    .max(4, "at most 4 questions are allowed"),
});
export type AskUserQuestionInput = z.infer<typeof AskUserQuestionInputSchema>;

export const askUserQuestionTool: Tool = {
  name: "AskUserQuestion",
  description:
    "Ask the user one or more multiple-choice questions and wait for their " +
    "answer. Use this when you need the user to make a decision among " +
    "concrete alternatives (e.g. which library, which approach, which files " +
    "to touch) rather than guessing or asking in free-form prose. Provide " +
    "1-4 questions, each with a short `header` chip, the full `question` " +
    "text, and 2-4 distinct `options` (each with a `label` and a short " +
    "`description` of its trade-offs). Set `multiSelect: true` when the user " +
    "may pick more than one option. Do NOT add an 'Other' option — the UI " +
    "provides a way to decline.",
  inputSchema: {
    type: "object" as const,
    properties: {
      questions: {
        type: "array",
        description: "1-4 multiple-choice questions to ask the user.",
        items: {
          type: "object",
          properties: {
            question: {
              type: "string",
              description: "The complete question text. Should end with a question mark.",
            },
            header: {
              type: "string",
              description: `Very short chip label (max ${HEADER_MAX} chars), e.g. "Library", "Approach".`,
            },
            options: {
              type: "array",
              description: "2-4 distinct choices.",
              items: {
                type: "object",
                properties: {
                  label: { type: "string", description: "Concise display text (1-5 words)." },
                  description: {
                    type: "string",
                    description: "What choosing this option means or implies.",
                  },
                },
                required: ["label"],
              },
            },
            multiSelect: {
              type: "boolean",
              description: "Allow selecting multiple options. Default false.",
            },
          },
          required: ["question", "header", "options"],
        },
      },
    },
    required: ["questions"],
  },

  async call(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = parseToolInput(AskUserQuestionInputSchema, input);
    if (!parsed.ok) {
      return parsed.result;
    }

    const questions: UserQuestion[] = [];
    const seenQuestions = new Set<string>();
    for (const raw of parsed.data.questions) {
      if (seenQuestions.has(raw.question)) {
        return { content: "Error: question texts must be unique", isError: true };
      }
      seenQuestions.add(raw.question);
      const seenLabels = new Set<string>();
      for (const opt of raw.options) {
        if (seenLabels.has(opt.label)) {
          return {
            content: `Error: option labels must be unique within "${raw.question}"`,
            isError: true,
          };
        }
        seenLabels.add(opt.label);
      }
      questions.push({
        question: raw.question,
        header: raw.header.slice(0, HEADER_MAX),
        options: raw.options,
        multiSelect: raw.multiSelect === true,
      });
    }

    if (!context.requestUserQuestion) {
      return {
        content:
          "Error: no interactive frontend is attached, so the user cannot be " +
          "prompted. Ask your question directly in your reply instead.",
        isError: true,
      };
    }

    const response = await context.requestUserQuestion({ questions });
    if (!response) {
      return {
        content: "The user declined to answer the question(s).",
        isError: false,
      };
    }

    const answersText = Object.entries(response.answers)
      .map(([question, answer]) => `"${question}" = "${answer}"`)
      .join(", ");
    return {
      content: `User has answered your questions: ${answersText}. Continue with the user's answers in mind.`,
      isError: false,
    };
  },

  isReadOnly(): boolean {
    return true;
  },

  isEnabled(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    // Interactive: must run serially so two questions never race for the
    // same keyboard / dialog slot.
    return false;
  },
};
