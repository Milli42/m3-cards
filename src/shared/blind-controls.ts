import { COVER_FEATURE } from "../const";
import type { TranslationKey } from "../localize";
import type { HassEntity, HomeAssistant } from "../types";

const COMMAND_FEATURE = {
  open_cover: COVER_FEATURE.OPEN,
  close_cover: COVER_FEATURE.CLOSE,
  stop_cover: COVER_FEATURE.STOP,
  set_cover_position: COVER_FEATURE.SET_POSITION,
} as const;
export type BlindCommand = keyof typeof COMMAND_FEATURE;

const STATUS_KEYS: Record<string, TranslationKey> = {
  open: "cover_status_open",
  closed: "cover_status_closed",
  opening: "cover_status_opening",
  closing: "cover_status_closing",
};

function available(entity: HassEntity | undefined): entity is HassEntity {
  return !!entity && Object.prototype.hasOwnProperty.call(STATUS_KEYS, entity.state);
}

function isPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
}

export function blindStatus(entity: HassEntity) {
  if (!available(entity)) return { position: undefined, status: "cover_status_unavailable" as const, open: false };
  const raw: unknown = entity.attributes.current_position;
  const position = isPosition(raw) ? raw : undefined;
  const open = entity.state === "opening" || (position !== undefined ? position > 0 : entity.state !== "closed");
  return { position, status: STATUS_KEYS[entity.state], open };
}

export function canControlBlind(entity: HassEntity | undefined, command: BlindCommand): boolean {
  return available(entity) && (Number(entity.attributes.supported_features) & COMMAND_FEATURE[command]) !== 0;
}

export async function sendBlindCommand(
  hass: HomeAssistant, id: string, command: BlindCommand, position?: number,
): Promise<void> {
  if (!id.startsWith("cover.") || !canControlBlind(hass.states[id], command)) return;
  if (command === "set_cover_position" && !isPosition(position)) return;
  await hass.callService("cover", command, command === "set_cover_position" ? { position } : {}, { entity_id: id });
}

export async function openRoomBlinds(hass: HomeAssistant, ids: string[]): Promise<void> {
  const entity_id = [...new Set(ids)].filter((id) => {
    const entity = hass.states[id];
    if (!id.startsWith("cover.") || !available(entity) || !canControlBlind(entity, "open_cover") || entity.state === "opening") return false;
    if (entity.state === "closing") return true;
    const { position } = blindStatus(entity);
    return position === undefined ? entity.state !== "open" : position < 100;
  });
  if (entity_id.length) await hass.callService("cover", "open_cover", {}, { entity_id });
}
