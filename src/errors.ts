/** An error whose message is meant for the model and the user. */
export class ToolError extends Error {}

export function causeOf(err: Error): string {
    if (err.name === 'TimeoutError') return 'the request timed out';
    const cause = err.cause as NodeJS.ErrnoException | undefined;
    return cause?.code ?? cause?.message ?? err.message;
}
