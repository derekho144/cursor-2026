import { EventEmitter } from "events";
import { describe, expect, it, vi } from "vitest";
import { attachImapErrorSink } from "./imapErrorSink";

describe("attachImapErrorSink", () => {
  it("prevents Node from throwing on an unhandled IMAP error event", () => {
    const client = new EventEmitter();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    attachImapErrorSink(client, "TestIMAP");

    expect(() => {
      client.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
    }).not.toThrow();

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("still throws when no sink is attached (documents the crash class)", () => {
    const client = new EventEmitter();
    expect(() => {
      client.emit("error", new Error("socket hang up"));
    }).toThrow(/socket hang up/);
  });
});
