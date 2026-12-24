/** A JSON parser message quotes the text it failed on: only the position may leave this process. */
export function safeErrorMessage(err: unknown): string {
  if (err instanceof SyntaxError) {
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec(err.message)?.[0];
    return at === undefined ? 'invalid JSON' : `invalid JSON ${at}`;
  }
  return err instanceof Error ? err.message : String(err);
}
