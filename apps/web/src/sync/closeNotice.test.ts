import { describe, expect, it } from "vitest";
import { closeNotice } from "./closeNotice";

describe("closeNotice", () => {
  it("explains a room that is too large", () => {
    expect(closeNotice(4413)).toBe(
      "This board is too large to sync (limit 4 MiB). Export it, trim it, and import it into a new board.",
    );
  });

  it.each([
    [4403, "This site isn't allowed to connect to the collaboration server."],
    [4429, "You're sending changes too fast; reconnecting shortly."],
    [4503, "The server is busy. Trying again…"],
    [4430, "Too many open connections from your network. Close some tabs and reload."],
  ])("explains close %i", (code, text) => {
    expect(closeNotice(code)).toBe(text);
  });

  it("says nothing for other codes", () => {
    expect(closeNotice(4400)).toBeNull();
    expect(closeNotice(1013)).toBeNull();
  });
});
