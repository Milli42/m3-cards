import { guessRoomIcon } from "./room-icons";

// Guesses an icon from a circuit's or an appliance's (German/English) name.
// Energy monitors create one power sensor per circuit and give none of them an
// icon, so a list of them would otherwise be a column of identical plugs.
// The first rule that matches wins: "dishwasher" has to come before "washer".
const DEVICE_ICON_RULES: readonly (readonly [RegExp, string])[] = [
  [/heat\s*pump|w(ä|ae)rmepumpe|mini\s*split/i, "mdi:heat-pump"],
  [/water\s*heater|hot\s*water|boiler|warmwasser/i, "mdi:water-boiler"],
  [/dehumidifier|luftentfeuchter|humidifier|befeuchter/i, "mdi:air-humidifier"],
  [/air\s*con|\ba\/?c\b|\bhvac\b|air\s*handler|condenser|klima/i, "mdi:air-conditioner"],
  [/furnace|heater|heating|heizung|heizl(ü|ue)fter|baseboard/i, "mdi:radiator"],
  [/\bev(se)?\b|\btruck\b|\bcar\b|charger|wallbox|tesla|lightning|\bauto\b/i, "mdi:car-electric"],
  [/hot\s*tub|jacuzzi|\bspa\b|whirlpool/i, "mdi:hot-tub"],
  [/\bpool\b/i, "mdi:pool"],
  [/sump|well\s*pump|\bpump\b|pumpe/i, "mdi:water-pump"],
  [/dish\s*washer|geschirrsp(ü|ue)ler|sp(ü|ue)lmaschine/i, "mdi:dishwasher"],
  [/dryer|trockner/i, "mdi:tumble-dryer"],
  [/washer|washing|waschmaschine|laundry/i, "mdi:washing-machine"],
  [/freezer|gefrier/i, "mdi:snowflake"],
  [/fridge|refrigerator|k(ü|ue)hlschrank/i, "mdi:fridge"],
  [/microwave|mikrowelle/i, "mdi:microwave"],
  [/oven|stove|range|cooktop|backofen|\bherd\b/i, "mdi:stove"],
  [/coffee|kaffee/i, "mdi:coffee-maker"],
  [/\btv\b|television|fernseher|media|theat(er|re)/i, "mdi:television"],
  [/network|router|server|\brack\b|netzwerk|modem/i, "mdi:router-network"],
  [/computer|\bpc\b|desktop|gaming/i, "mdi:desktop-classic"],
  [/light|lamp|licht|beleuchtung/i, "mdi:lightbulb-group"],
  [/\bfans?\b|ventilator|l(ü|ue)fter/i, "mdi:fan"],
  [/solar|\bpv\b/i, "mdi:solar-power"],
  [/workshop|werkstatt|tools/i, "mdi:hammer-wrench"],
];

const NO_ROOM = guessRoomIcon("");

export function guessDeviceIcon(name: string, fallback = "mdi:power-plug"): string {
  for (const [re, icon] of DEVICE_ICON_RULES) {
    if (re.test(name)) return icon;
  }
  const room = guessRoomIcon(name);
  return room === NO_ROOM ? fallback : room;
}
