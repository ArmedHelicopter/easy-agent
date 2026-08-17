import { z } from "zod";

export const AgentInputSchema = z.object({
  prompt: z
    .string({
      message: "'prompt' is required and must be a non-empty string.",
    })
    .min(1, "'prompt' is required and must be a non-empty string."),
  description: z
    .string({
      message: "'description' is required.",
    })
    .min(1, "'description' is required."),
  subagent_type: z.string().optional(),
  model: z.string().optional(),
  run_in_background: z.boolean().optional(),
  isolation: z.enum(["none", "worktree"]).optional(),
  name: z.string().optional(),
  team_name: z.string().optional(),
});

export type AgentInput = z.infer<typeof AgentInputSchema>;
