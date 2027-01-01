---
title: M3 Top Consumers Card
type: m3-top-consumers-card
category: energy
display: Top Consumers
summary: Ranking of the largest consumers, by kWh or cost
table_order: 6
section_order: 10
---

Replaces the native `energy-devices-graph` card: shows the biggest
individual consumers for a time range as a ranking, by default fed from
the devices section of the HA Energy dashboard.

<img src="docs/images/top-consumers-card.png" alt="Top Consumers Card" width="440">

<details>
<summary>Configuration, examples & options</summary>

```yaml
type: custom:m3-top-consumers-card
source: energy
period: today
top_count: 7
```

### Data source and time range

- **`source: energy`** (default): reads the configured device statistic
  IDs from `energy/get_prefs` and loads their consumption for the chosen
  `period` (`today`, `yesterday`, `week`, `month`) via
  `recorder/statistics_during_period`. The header total is the sum of the
  MEASURED devices, not necessarily the entire home consumption.
- **`source: entities`**: a manual list of energy sensors (kWh) via
  `entities`, for when no Energy dashboard is set up or a custom selection
  is desired.
- Refreshes every 15 minutes. Devices with 0 kWh in the period are omitted
  entirely.

### Live power

<img src="docs/images/top-consumers-live.png" alt="Top Consumers Card in Live mode — a quiet evening, the truck and the dryer running, and all devices opened" width="440">

Choose **Live** in the period picker to see what is drawing power right now.
Every device is a tile whose size and color follow its power: teal for a
trickle, then green, yellow and orange, up to red for a big load. The five
largest get a tile of their own and the others share one. A sheen crosses each
tile, faster the more power it draws.

- **Tap a tile** to see its share in the header. Tap it again for its details.
- **Tap the header** or the tile with the others to list the rest, and any
  device whose tile is too small for its name.
- Tile sizes are softened, so small loads stay visible next to a charging car.
  The numbers are exact. Readings change at once, but tiles only move once the
  power has changed by about 12%.
- Add a whole-home consumption sensor to show its reading as the total and the
  untracked remainder as a tile. Without one, the total and the shares cover
  the tracked devices only. If the whole-home reading is unavailable or lower
  than the device sum, the opened card says so.
- Devices without an icon get one guessed from their name. Set `icon`, `name`
  or `color` per device to choose your own.

### Today and Month tabs

<img src="docs/images/top-consumers-tabs.png" alt="Top Consumers Card with Now, Today and Month tabs — power right now, what each device cost today, and this month" width="440">

Give the card your whole-home cost and energy sensors and its header becomes
**Now**, **Today** and **Month**, each with its total. Choose one and the tiles
rearrange to show what every device cost in that period, colored by its share
of the total. It holds what the Energy & Cost card shows for the whole home,
and where it went.

```yaml
type: custom:m3-top-consumers-card
period: live
power_entity: sensor.house_power
power_entities:
  - entity: sensor.heat_pump_power
  - entity: sensor.truck_power
    today_energy: sensor.daily_truck_electricity_usage    # Optional, see below
    month_energy: sensor.monthly_truck_electricity_usage
today_cost: sensor.daily_electricity_cost
today_energy: sensor.daily_electricity_usage
month_cost: sensor.monthly_electricity_cost
month_energy: sensor.monthly_electricity_usage
currency: USD
```

- **Every device needs an energy sensor per period.** The card looks for them on
  the same device as the power sensor, by names such as "Energy Today" and
  "Energy This Month", which the Emporia Vue integration provides. The editor
  lists what it found under **Today and month** and lets you choose another.
- A device's cost is its energy times the price per kWh, which is the
  whole-home cost divided by the whole-home energy. Without a cost sensor the
  tabs show kWh. **Now** shows what the current power costs per hour.
- What no device accounts for is the **Untracked** tile. That includes devices
  without an energy sensor.
- The tabs show whatever period the sensors count. If the whole-home sensor
  follows a billing month, the devices' sensors should too.
- A tab appears once one of its two whole-home sensors is set. Tap the open tab
  to list the rest, as you would the header.

**The classic look.** `look: classic` brings back the total with one segmented
bar. Select the header to see the top three active devices (or the configured
`top_count`), then the overflow row for the others.

```yaml
type: custom:m3-top-consumers-card
period: live
power_entity: sensor.house_power    # Optional; use home load, not net grid import
power_entities:
  - entity: sensor.heat_pump_power
  - entity: sensor.office_power
    name: Office
  - entity: sensor.fridge_power
```

Use power sensors in W or kW, not energy meters in kWh. Off, unavailable,
and negative device readings do not appear. The card updates as Home Assistant receives new readings; it does not query Recorder in Live
mode. `source`, `entities`, `unit_mode` and the price source apply only to historical periods.

### Ranking, overflow row, name cleanup

- Sorted descending by consumption. `top_count` (default 3) devices are
  shown as full rows with share bars.
- All remaining devices land, depending on `rest_mode`, in a collapsible
  overflow row (`collapse`, default), are omitted entirely (`hide`), or
  are also shown as full rows (`show_all`). In the classic Live look, `show_all`
  uses full rows after you open the overflow. In the mosaic, `hide` leaves the
  others out and the other two behave the same.
- `name_strip` removes regex/text patterns from entity names (default:
  `^Plug \d+ - ` and ` Energy$`, and in Live mode also what energy monitors
  such as the Emporia Vue append, ` Power Minute Average$` and ` Power$`);
  overridable per device via `name` in
  `entities` (an override disables cleanup for that device).
- Device colors are assigned cyclically from `palette` (default: 8 tones
  from the project's color system), fixed per device via `color`.
- Reordering on data refresh is smoothly animated (respects
  `animation`/`prefers-reduced-motion`).

### `unit_mode: cost` — rank by cost instead of kWh

```yaml
type: custom:m3-top-consumers-card
source: energy
unit_mode: cost
price_source: energy_dashboard
```

Ranks devices by cost instead of consumption (value per device = kWh ×
price). The price source (`price_source`) works identically to the M3 Cost
Card further below — see there for details on
`energy_dashboard`/`input_number`/`fixed`. Since HA doesn't keep a separate
cost statistic per device (only for total grid import), with
`price_source: energy_dashboard` an effective price is derived from total
cost ÷ total grid-import consumption for the chosen period. The row
subtitle becomes two-part ("{kWh} kWh · {x}% of cost"), header total and
overflow row appear in `currency`.

### Configuration options

| Option | Type | Default | Description |
|---|---|---|---|
| `source` | `energy` \| `entities` | `energy` | Data source |
| `entities` | list | – | Only for `source: entities` — `entity`, optionally `name`/`icon`/`color` |
| `period` | `live` \| `today` \| `yesterday` \| `week` \| `month` | `today` | Live power or historical time range |
| `power_entity` | string | – | Optional whole-home power sensor for `period: live` |
| `power_entities` | list | – | Device power sensors for `period: live` — `entity`, optionally `name`/`icon`/`color`, and `today_energy`/`month_energy` for the tabs |
| `today_cost` / `today_energy` / `month_cost` / `month_energy` | string | – | Whole-home sensors that add the Today and Month tabs to the mosaic |
| `look` | `mosaic` \| `classic` | `mosaic` | How `period: live` is drawn |
| `top_count` | number | `3` | Number of full rows before the overflow row (not in the mosaic) |
| `rest_mode` | `collapse` \| `hide` \| `show_all` | `collapse` | Behavior for devices beyond `top_count` |
| `name_strip` | string[] | see above | Regex/text patterns removed from entity names |
| `unit_mode` | `energy` \| `cost` | `energy` | Rank by kWh or by cost |
| `price_source` / `price_entity` / `price` / `price_unit` / `currency` | see M3 Cost Card | `energy_dashboard` | Only for `unit_mode: cost`. The tabs use `currency` too, by default that of the cost sensors or of Home Assistant |
| `name` | string | "Top Consumers" | Displayed name (not with the tabs, which take its place) |
| `icon` | string | `mdi:trophy-outline` | Icon in the icon tile (not in the mosaic) |
| `subtitle` | string | "{period} · {n} devices" | Subtitle override |
| `accent_color` | string | `#85b7eb`; `primary` on a card added from the card picker | Color of the header total. The mosaic colors it by power instead |
| `palette` | string[] | see above | Cyclically assigned device colors (not in the mosaic) |
| `text_color` / `secondary_text_color` | string | theme default | Name / subtitle & percentage row |
| `card_background` | string | glass/solid background | Card background |
| `animation` | `auto` \| `on` \| `off` | `auto` | Reorder animation; `auto`/`on` respect `prefers-reduced-motion` |
| `glass_background` | boolean | `true` | Frosted glass background |
| `radius` / `corners` | number / object | `28` | Corner radius, optional per corner |

</details>
