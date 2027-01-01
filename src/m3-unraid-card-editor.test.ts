import { afterEach, describe, expect, it, vi } from "vitest";

describe("Unraid card editor", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers every sensor for a temperature, whatever its device class", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { UNRAID_SCHEMA } = await import("./m3-unraid-card-editor");
    const temperatures = UNRAID_SCHEMA.filter(({ name }) => name.endsWith("_temperature"));
    expect(temperatures.map(({ name }) => name)).toEqual([
      "cpu_temperature",
      "nvme_temperature",
      "nvme_2_temperature",
      "hdd_temperature",
      "parity_temperature",
    ]);
    for (const { selector } of temperatures) expect(selector).toEqual({ entity: { filter: { domain: "sensor" } } });
  });
});
