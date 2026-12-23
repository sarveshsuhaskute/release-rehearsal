/** A problem with the tool, the config or the app folders. The CLI turns it into exit code 2. */
export class ToolError extends Error {
  details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ToolError';
    this.details = details;
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
