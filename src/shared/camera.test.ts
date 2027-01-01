import { describe, expect, it } from "vitest";
import type { HomeAssistant, M3CameraCardConfig } from "../types";
import {
  aspectRatio,
  cameraEntities,
  cameraGroups,
  cameraName,
  cameraPlayer,
  cameraPtz,
  canMove,
  feedHealth,
  hasMotion,
  playerConfig,
  pressCalls,
  releaseCalls,
  videoSign,
} from "./camera";

const hass = (states: Record<string, string>) =>
  ({
    states: Object.fromEntries(
      Object.entries(states).map(([id, state]) => [
        id,
        {
          entity_id: id,
          state,
          attributes: { friendly_name: `Friendly ${id}` },
        },
      ]),
    ),
  }) as unknown as HomeAssistant;

const config = (groups: unknown): M3CameraCardConfig => ({ type: "custom:m3-camera-card", groups }) as M3CameraCardConfig;

describe("cameraGroups", () => {
  it("lets one button hold several cameras, written either way", () => {
    const [group] = cameraGroups(
      config([
        {
          name: "House",
          icon: "mdi:home",
          cameras: ["camera.front", { url: "back" }],
        },
      ]),
    );
    expect(group).toEqual({
      name: "House",
      icon: "mdi:home",
      cameras: [{ entity: "camera.front" }, { url: "back" }],
    });
  });

  it("leaves out cameras and buttons the editor has only just added", () => {
    expect(cameraGroups(config([{ cameras: [{}] }, { name: "Empty" }, null, { cameras: [{}, { url: "shop" }] }]))).toHaveLength(1);
    expect(cameraGroups(config(undefined))).toEqual([]);
  });

  it("names a button after its first camera", () => {
    expect(cameraGroups(config([{ cameras: ["camera.front"] }]), hass({ "camera.front": "idle" }))[0].name).toBe("Friendly camera.front");
  });
});

it("never shows an address as a name, because it can hold a password", () => {
  expect(cameraName({ url: "rtsp://user:secret@10.0.0.2/stream" })).toBe("");
  expect(cameraName({ url: "front_yard" })).toBe("front yard");
});

describe("playerConfig", () => {
  it("passes the player's own options on and keeps this card's to itself", () => {
    const out = playerConfig({
      entity: "camera.a",
      name: "A",
      motion: "binary_sensor.a",
      ptz: { left: "button.l" },
      mode: "mse",
      muted: false,
    });
    expect(out).toMatchObject({
      type: "custom:webrtc-camera",
      entity: "camera.a",
      mode: "mse",
      muted: false,
      ui: true,
    });
    for (const key of ["name", "motion", "ptz"]) expect(out).not.toHaveProperty(key);
  });

  it("adds the user's style after its own", () => {
    expect(playerConfig({ url: "a", style: "video { filter: none; }" }, "contain").style).toMatch(/object-fit: contain.*filter: none; }$/);
  });
});

describe("moving a camera", () => {
  const entities = {
    left: "button.left",
    home: "button.home",
    stop: "button.stop",
    up: "sensor.up",
  };
  const webrtc = {
    service: "onvif.ptz",
    data_left: { pan: "LEFT" },
    data_start_right: { pan: "RIGHT" },
    data_end_right: { stop: true },
    data_long_zoom_in: { zoom: 5 },
    data_zoom_in: { zoom: 1 },
    service_up: "script.camera_up",
  };

  it("knows which moves there are", () => {
    expect(["left", "right", "up", "home"].map((n) => canMove(entities, n as "left"))).toEqual([true, false, false, true]);
    expect(["left", "right", "up", "down", "zoom_in"].map((n) => canMove(webrtc, n as "left"))).toEqual([true, true, true, false, true]);
    expect(canMove(undefined, "left")).toBe(false);
  });

  it("presses an entity and its stop on letting go, but not after home", () => {
    expect(pressCalls(entities, "left")).toEqual([
      {
        domain: "button",
        service: "press",
        data: { entity_id: "button.left" },
      },
    ]);
    expect(releaseCalls(entities, "left", 50)).toEqual([
      {
        domain: "button",
        service: "press",
        data: { entity_id: "button.stop" },
      },
    ]);
    expect(releaseCalls(entities, "home", 50)).toEqual([]);
  });

  it("follows the WebRTC Camera card's order: start, end, then tap or hold", () => {
    expect(pressCalls(webrtc, "left")).toEqual([]);
    expect(releaseCalls(webrtc, "left", 50)).toEqual([{ domain: "onvif", service: "ptz", data: { pan: "LEFT" } }]);
    expect(pressCalls(webrtc, "right")).toEqual([{ domain: "onvif", service: "ptz", data: { pan: "RIGHT" } }]);
    expect(releaseCalls(webrtc, "right", 900)).toEqual([{ domain: "onvif", service: "ptz", data: { stop: true } }]);
    expect(releaseCalls(webrtc, "zoom_in", 900)[0].data).toEqual({ zoom: 5 });
    expect(releaseCalls(webrtc, "zoom_in", 100)[0].data).toEqual({ zoom: 1 });
    expect(releaseCalls(webrtc, "up", 100)).toEqual([{ domain: "script", service: "camera_up", data: {} }]);
  });
});

describe("cameraPlayer", () => {
  it("leaves an entity to Home Assistant", () => {
    expect(cameraPlayer({ entity: "camera.a" })).toBe("ha");
    expect(cameraPlayer({ entity: "camera.a", name: "A", motion: "binary_sensor.a", ptz: { left: "button.l" }, muted: false })).toBe("ha");
  });

  it("needs the WebRTC Camera card for an address and for that card's options", () => {
    expect(cameraPlayer({ url: "front" })).toBe("webrtc");
    expect(cameraPlayer({ url: "front", player: "ha" })).toBe("webrtc");
    expect(cameraPlayer({ entity: "camera.a", mode: "mse" })).toBe("webrtc");
  });

  it("does as the config says", () => {
    expect(cameraPlayer({ entity: "camera.a", player: "webrtc" })).toBe("webrtc");
    expect(cameraPlayer({ entity: "camera.a", mode: "mse", player: "ha" })).toBe("ha");
  });
});

describe("the camera's own controls", () => {
  const entities = {
    "camera.yard_fluent": { device_id: "yard" },
    "button.yard_ptz_left": { device_id: "yard", translation_key: "ptz_left" },
    "button.renamed": { device_id: "yard", translation_key: "ptz_stop" },
    "button.yard_ptz_right": { device_id: "yard" },
    "button.yard_ptz_left_up": { device_id: "yard", translation_key: "ptz_left_up" },
    "button.yard_guard": { device_id: "yard", translation_key: "guard_go_to" },
    "number.yard_zoom": { device_id: "yard", translation_key: "zoom" },
    "button.shop_ptz_up": { device_id: "shop", translation_key: "ptz_up" },
    "camera.fixed": { device_id: "fixed" },
    "button.fixed_ptz_stop": { device_id: "fixed", translation_key: "ptz_stop" },
  };
  const home = (zoom: string) =>
    ({ entities, states: { "number.yard_zoom": { state: zoom, attributes: { min: 0, max: 33 } } } }) as unknown as HomeAssistant;

  it("are the buttons on the same device", () => {
    expect(cameraPtz({ entity: "camera.yard_fluent" }, home("0"))).toEqual({
      left: "button.yard_ptz_left",
      right: "button.yard_ptz_right",
      stop: "button.renamed",
      home: "button.yard_guard",
      zoom: "number.yard_zoom",
    });
    expect(cameraPtz({ entity: "camera.fixed" }, home("0"))).toBeUndefined();
  });

  it("give way to the config", () => {
    const ptz = { up: "button.mine" };
    expect(cameraPtz({ entity: "camera.yard_fluent", ptz }, home("0"))).toBe(ptz);
    expect(cameraPtz({ entity: "camera.yard_fluent", ptz: false }, home("0"))).toBeUndefined();
  });

  it("zoom by the slider where there are no zoom buttons", () => {
    const ptz = cameraPtz({ entity: "camera.yard_fluent" }, home("0"))!;
    const value = (zoom: string, name: "zoom_in" | "zoom_out") => pressCalls(ptz, name, home(zoom))[0]?.data.value;
    expect(canMove(ptz, "zoom_in")).toBe(true);
    expect([value("10", "zoom_in"), value("10", "zoom_out"), value("32", "zoom_in"), value("1", "zoom_out")]).toEqual([13, 7, 33, 0]);
    expect(value("unavailable", "zoom_in")).toBeUndefined();
    expect(releaseCalls(ptz, "zoom_in", 50)).toEqual([]);
  });
});

describe("feedHealth", () => {
  it("is live only while new pictures arrive", () => {
    let health = { at: 0, seen: false } as Parameters<typeof feedHealth>[0];
    const look = (sign: number | undefined, now: number) => {
      const out = feedHealth(health, sign, now);
      health = out.health;
      return out.status;
    };
    expect(look(undefined, 1000)).toBe("wait");
    expect(look(1, 2000)).toBe("live");
    expect(look(1, 4000)).toBe("live");
    expect(look(1, 8000)).toBe("wait");
    expect(look(1, 23000)).toBe("lost");
    expect(look(2, 24000)).toBe("live");
  });

  it("counts pictures rather than trusting the clock of a live stream", () => {
    const video = (frames: number, currentTime: number) =>
      ({
        readyState: 4,
        currentTime,
        getVideoPlaybackQuality: () => ({ totalVideoFrames: frames }),
      }) as unknown as HTMLVideoElement;
    expect(videoSign(video(50, 9))).toBe(videoSign(video(50, 12)));
    expect(videoSign(video(51, 12))).not.toBe(videoSign(video(50, 12)));
    expect(videoSign(video(0, 12), 3)).not.toBe(videoSign(video(0, 12), 2));
    expect(videoSign(video(0, 12))).toBe(12);
    expect(videoSign(undefined)).toBeUndefined();
  });
});

it("finds motion on any sensor and lists what the card reads", () => {
  const camera = {
    entity: "camera.a",
    motion: ["binary_sensor.a", "binary_sensor.b"],
  };
  expect(hasMotion(hass({ "binary_sensor.a": "off", "binary_sensor.b": "on" }), camera)).toBe(true);
  expect(hasMotion(hass({ "binary_sensor.a": "unavailable" }), camera)).toBe(false);
  expect(cameraEntities(config([{ cameras: [camera] }]))).toEqual(["binary_sensor.a", "binary_sensor.b", "camera.a"]);
});

it("reads picture shapes and ignores nonsense", () => {
  expect(aspectRatio("4:3")).toBe("4 / 3");
  expect(aspectRatio(1.5)).toBe("1.5 / 1");
  for (const bad of [undefined, "", "wide", "0:9", "16:0"]) expect(aspectRatio(bad)).toBe("16 / 9");
});
