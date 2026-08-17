import { z } from "zod";
import { writeProjectMemory } from "../context/memory/memdir.js";
import type { Tool, ToolResult } from "./Tool.js";
import { parseToolInput } from "./validation.js";

export const MemoryWriteInputSchema = z.object({
  name: z.string().min(1, "name is required"),
  description: z.string().min(1, "description is required"),
  type: z.enum(["user", "feedback", "project", "reference"]),
  content: z.string().min(1, "content is required"),
  file_name: z.string().optional(),
});
export type MemoryWriteInput = z.infer<typeof MemoryWriteInputSchema>;

export const memoryWriteTool: Tool = {
  name: "MemoryWrite",
  description:
    "Save durable project memory for future conversations. Only store information that cannot be derived directly from the current repository state.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short memory title." },
      description: { type: "string", description: "One-line hook used in MEMORY.md." },
      type: {
        type: "string",
        enum: ["user", "feedback", "project", "reference"],
        description: "Memory type.",
      },
      content: { type: "string", description: "Full markdown memory content." },
      file_name: { type: "string", description: "Optional target file name." },
    },
    required: ["name", "description", "type", "content"],
    additionalProperties: false,
  },
  async call(rawInput, context): Promise<ToolResult> {
    const parsed = parseToolInput(MemoryWriteInputSchema, rawInput);
    if (!parsed.ok) return parsed.result;
    const { name, description, type, content, file_name } = parsed.data;
    const fileName = file_name?.trim() || undefined;

    const result = await writeProjectMemory({
      cwd: context.cwd,
      name,
      description,
      type,
      content,
      ...(fileName ? { fileName } : {}),
    });

    return {
      content: result.updatedExisting
        ? `Updated ${type} memory in ${result.fileName}.`
        : `Saved ${type} memory to ${result.fileName}.`,
    };
  },
  isReadOnly() {
    return false;
  },
  isEnabled() {
    return true;
  },
};
