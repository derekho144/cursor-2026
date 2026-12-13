import type { EventEmitter } from "events";

/**
 * ImapFlow extends EventEmitter and emits `error` on socket reset / timeout /
 * protocol failures. Without a listener, Node throws and exits the process.
 * Attach this immediately after construction, before connect().
 */
export function attachImapErrorSink(
  client: EventEmitter,
  label: string
): void {
  client.on("error", (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code ?? "")
        : "";
    console.error(
      `[${label}] IMAP error (connection will close; scan/job should fail closed):`,
      code ? `${code}: ${message}` : message
    );
  });
}
