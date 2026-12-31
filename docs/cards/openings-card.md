---
title: M3 Openings Card
type: m3-openings-card
category: presence
display: Openings
summary: Windows and doors — what is open, for how long, and a warning when it is cold outside
table_order: 4
section_order: 49
---

Track windows, doors, gates, garages and locks in one card. Open and unlocked
items show how long they have held that state. Everything closed and locked
folds into one line.

<img src="docs/images/openings-card.png" alt="Openings Card" width="440">

<details>
<summary>Configuration, examples & options</summary>

### Find them yourself

```yaml
type: custom:m3-openings-card
outdoor_temperature: sensor.outdoor_temperature
```

Without `entities` the card finds binary sensors of class `door`, `window`,
`opening` or `garage_door`, covers of class `garage`, `gate` or `door`, and
all locks. `include_area`, `include_label` and `exclude_entities` narrow
discovery. In discovery mode, entries under `entities` customize the matching
entities. When a listed cover shares a device with a listed binary sensor, the
cover represents that device.

### Or name them

```yaml
type: custom:m3-openings-card
title: Windows and doors
entities:
  - binary_sensor.bathroom_window          # the bare id works
  - cover.garage_door
  - lock.front_door
  - entity: binary_sensor.balcony_door
    name: Balcony door
    icon: mdi:door-sliding
    tap_action:
      action: navigate
      navigation_path: /lovelace/balcony
outdoor_temperature: sensor.outdoor_temperature
warn_after_minutes: 15
cold_below: 10
max_chips: 4
```

A list turns discovery off; `auto_discover: true` turns it back on.

### What it shows

- **Open or unlocked:** the header counts what is open. Each open or unlocked
  item gets a tile with how long it has been that way, longest first, using
  recorder history when available. Covers show Opening or Closing while
  moving. Use the arrow or lock button on a tile to close or lock it directly.
- **Cold warning:** a door or window binary sensor, or a door, gate or garage
  cover, adds the outdoor temperature after `warn_after_minutes` when the
  reading is below `cold_below`. Without a usable outdoor reading, eligible
  tiles highlight the duration on time alone.
- **Unreachable or jammed:** these get a tile of their own and never count as
  closed. Beyond `max_chips`, unreachable sensors join the fold.
- **Closed:** one line says how many items are closed. Tap **Show** for their
  tiles, with **Open** and **Unlock** buttons on closed covers and locked
  locks. Device buttons send their commands immediately, separately from the
  tile's tap action.
- **All closed or secure:** the line reads **All closed**, or **All secure**
  when the list includes a cover or lock, and names the last item opened.
- Tap a tile to open details or run the configured `tap_action`.

### Options

| Option | Default | Description |
| --- | --- | --- |
| `entities` | — | Binary sensors, covers and locks, as ids or `{entity, name, icon, tap_action}` |
| `auto_discover` | `true` without `entities` | Discover opening sensors, eligible covers and locks |
| `include_area`, `include_label`, `exclude_entities` | — | Narrow discovery |
| `include_covers` | `true` | Discover garage, gate and door covers |
| `include_locks` | `true` | Discover lock entities |
| `show_open_controls` | `true` | Show Open and Unlock buttons on closed items |
| `title`, `icon` | "Windows and doors", by state | Header |
| `outdoor_temperature` | — | Temperature sensor for the cold warning |
| `warn_after_minutes` | `15` | Minutes open before a tile warns |
| `cold_below` | `10` | Outdoor temperature below which it warns |
| `max_chips` | `4` | Unreachable sensors shown before the rest join the fold |
| `tap_action` | `more-info` | For every tile |
| `color_open`, `color_warn`, `color_closed` | amber, red, green | The three states |
| `card_background`, `text_color`, `secondary_text_color` | — | The card's own colours |
| `animation`, `haptics`, `glass_background`, `radius`, `corners`, `detail_mode` | — | The usual shared options |

</details>
