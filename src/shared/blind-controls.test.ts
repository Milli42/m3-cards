import { describe, expect, it, vi } from "vitest";
import type { HassEntity, HomeAssistant } from "../types";
import * as controls from "./blind-controls";

function cover(state: string, features = 15, position?: number): HassEntity {
  return {
    entity_id: "cover.left", state, last_changed: "2026-01-01T00:00:00Z", last_updated: "2026-01-01T00:00:00Z",
    attributes: { supported_features: features, current_position: position },
  };
}

describe("blind controls", () => {
  it("reports position and movement, but discards stale unavailable readings", () => {
    expect(controls).toHaveProperty("blindStatus");
    expect(controls.blindStatus(cover("closing", 15, 35))).toEqual({ position: 35, status: "cover_status_closing", open: true });
    expect(controls.blindStatus(cover("opening", 15, 0))).toMatchObject({ status: "cover_status_opening", open: true });
    expect(controls.blindStatus(cover("closed", 3))).toEqual({ position: undefined, status: "cover_status_closed", open: false });
    expect(controls.blindStatus(cover("unavailable", 15, 35))).toEqual({ position: undefined, status: "cover_status_unavailable", open: false });
    expect(controls.blindStatus(cover("open", 15, Infinity)).position).toBeUndefined();
  });

  it("calls only the advertised cover services with the exact target and position", async () => {
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = { callService, states: { "cover.left": cover("open", 15, 35) } } as unknown as HomeAssistant;
    await controls.sendBlindCommand(hass, "cover.left", "open_cover");
    await controls.sendBlindCommand(hass, "cover.left", "stop_cover");
    await controls.sendBlindCommand(hass, "cover.left", "close_cover");
    await controls.sendBlindCommand(hass, "cover.left", "set_cover_position", 65);
    expect(callService.mock.calls).toEqual([
      ["cover", "open_cover", {}, { entity_id: "cover.left" }],
      ["cover", "stop_cover", {}, { entity_id: "cover.left" }],
      ["cover", "close_cover", {}, { entity_id: "cover.left" }],
      ["cover", "set_cover_position", { position: 65 }, { entity_id: "cover.left" }],
    ]);
  });

  it("does nothing for missing, unavailable or unsupported entities and invalid positions", async () => {
    const callService = vi.fn();
    const hass = { callService, states: { "cover.left": cover("open", 1, 35) } } as unknown as HomeAssistant;
    await controls.sendBlindCommand(hass, "cover.missing", "open_cover");
    await controls.sendBlindCommand(hass, "cover.left", "stop_cover");
    hass.states["cover.left"] = cover("unknown");
    await controls.sendBlindCommand(hass, "cover.left", "open_cover");
    hass.states["cover.left"] = cover("open", 15, 35);
    for (const position of [undefined, NaN, -1, 101]) {
      await controls.sendBlindCommand(hass, "cover.left", "set_cover_position", position);
    }
    expect(callService).not.toHaveBeenCalled();
  });

  it("opens only eligible covers in the tapped room in one call", async () => {
    expect(controls).toHaveProperty("openRoomBlinds");
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = { callService, states: {
      "cover.left": cover("open", 15, 42),
      "cover.right": cover("closed", 3, 0),
      "cover.full": cover("open", 15, 100),
      "cover.moving": cover("opening", 15, 25),
      "cover.offline": cover("unavailable", 15, 10),
      "cover.fixed": cover("closed", 2),
      "cover.other_room": cover("closed", 3),
    } } as unknown as HomeAssistant;
    await controls.openRoomBlinds(hass, ["cover.left", "cover.right", "cover.left", "cover.full", "cover.moving", "cover.offline", "cover.fixed", "cover.missing"]);
    expect(callService.mock.calls).toEqual([["cover", "open_cover", {}, { entity_id: ["cover.left", "cover.right"] }]]);
  });

  it("makes no service call when nothing in the room needs opening", async () => {
    const callService = vi.fn();
    const hass = { callService, states: { "cover.left": cover("open", 3) } } as unknown as HomeAssistant;
    await controls.openRoomBlinds(hass, ["cover.left"]);
    expect(callService).not.toHaveBeenCalled();
  });
});
