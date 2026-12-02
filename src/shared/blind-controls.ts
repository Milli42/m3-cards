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

function fullyClosed(entity: HassEntity): boolean {
  return entity.state === "closed" && (blindStatus(entity).position ?? 0) === 0;
}

export function roomBlindAction(states: HomeAssistant["states"], ids: string[]) {
  const covers = [...new Set(ids)].filter((id) => id.startsWith("cover."));
  const active = covers.filter((id) => available(states[id]) && !fullyClosed(states[id]));
  if (!active.length && !covers.every((id) => available(states[id]) && fullyClosed(states[id]))) return undefined;

  const service = active.length ? "close_cover" : "open_cover";
  const entity_id = (active.length ? active : covers).filter((id) =>
    canControlBlind(states[id], service) && states[id].state !== "closing");
  return entity_id.length ? { service, entity_id } : undefined;
}

export async function toggleRoomBlinds(hass: HomeAssistant, ids: string[]): Promise<void> {
  const action = roomBlindAction(hass.states, ids);
  if (action) await hass.callService("cover", action.service, {}, { entity_id: action.entity_id });
}
