import { describe, expect, it } from "vitest";
import { closeNotice } from "./closeNotice";

describe("closeNotice", () => {
  it("explains a room that is too large", () => {
    expect(closeNotice(4413)).toBe(
      "This board is too large to sync (limit 4 MiB). Export it and remove some content.",
    );
  });

  it("says nothing for other codes", () => {
    expect(closeNotice(4400)).toBeNull();
    expect(closeNotice(1013)).toBeNull();
  });
});
