import { describe, expect, it } from "vitest";
import { odometerDigits } from "./vehicle-strip";

describe("odometerDigits", () => {
  it("rounds down like an odometer, and is never negative", () => {
    expect(odometerDigits(12486.9)).toBe("12486");
    expect(odometerDigits(0.4)).toBe("0");
    expect(odometerDigits(-3)).toBe("0");
  });
});
