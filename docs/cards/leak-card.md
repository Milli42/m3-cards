---
title: M3 Leak Card
type: m3-leak-card
category: presence
display: Leak
summary: Water-sensor overview with a quiet OK state and a loud alarm + shut-off
table_order: 2
section_order: 25
---

Water-sensor overview with two clearly separated states: quiet when everything
is dry, unmistakable on alarm — including a direct shut-off. Auto-discovers
`binary_sensor`s of `device_class: moisture`, finds each sensor's battery
sibling, and colours the whole card red the moment one reports water.

<img src="docs/images/leak-card.png" alt="Leak Card" width="440">

<details>
<summary>Configuration, examples & options</summary>

```yaml
type: custom:m3-leak-card
auto_discover: true
valve_entity: valve.main_water        # optional: valve / switch / cover
# siren_entity: siren.alarm           # optional, for the acknowledge button
```

By default, `show_only_wet` shows every wet sensor during an alarm. When no
sensor is wet, the card shows a compact header with any valve and test chips.
The header reflects the full sensor set.

Enable **Display → Hide when all sensors are dry and healthy** (`hide_when_ok: true`)
to hide the entire card rather than just the list. It returns for a leak or
when a monitored sensor is stale, unavailable, unknown, or missing. It stays
visible in edit previews and when no sensors have been found.

Set `show_only_wet: false` to list dry and offline sensors as well.
`collapse_ok` folds that list behind a header chevron while all sensors are OK. `max_visible` puts
extra rows behind a "show N more" toggle and shows the full list during an alarm.

### Configuration options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `auto_discover` | boolean | `true` | Find `device_class: moisture` sensors |
| `include_area` / `exclude_entities` | list | – | Narrow discovery |
| `sensors` | list | – | Manual list: `{ entity, name, icon, battery_entity, last_seen_entity }` — `last_seen_entity` is a timestamp sensor whose state is the device's last message |
| `valve_entity` | string | – | Shut-off valve (valve/switch/cover) — only then is the shut-off button shown |
| `confirm_shutoff` | boolean | `false` | Ask before shutting off |
| `siren_entity` / `ack_entity` | string | – | Silenced / acknowledged on the ack button |
| `stale_check` | `proof` / `activity` / `off` | `proof` | When a quiet sensor counts as unreachable. `proof`: only when a last-seen time proves the gap — a sensor ending in `_last_seen` with `device_class: timestamp` on the same device (Zigbee2MQTT, with `last_seen` enabled), a `last_seen_entity`, or a `last_reported` on the state. `activity`: also when nothing on the device has changed for `stale_hours` — this can flag a healthy dry sensor whose device has no frequently changing entity. `off`: only `unavailable` warns |
| `stale_hours` | number | `24` | How long a silence lasts before `stale_check` counts it |
| `battery_warn` / `battery_critical` | number | `40` / `20` | Battery chip thresholds |
| `test_interval_days` | number | `0` | Show a "test due" chip after N days (with `last_test_entity`) |
| `show_only_wet` | boolean | `true` | Show only wet sensor rows and hide the list when none are wet |
| `hide_when_ok` | boolean | `false` | Hide the entire card while all monitored sensors are dry and healthy |
| `max_visible` | number | – | Show only this many sensors, the rest behind a toggle |
| `collapse_ok` | boolean | `false` | Fold the list into the header while all dry |
| `notify_service` / `notify_enabled` | – | – | Optional push on water detection (off by default) |

> The card is the **overview**, not the alarm. Pair it with an automation that
> sends a critical push (`push: sound: critical` on iOS, a high-priority
> channel on Android) so you're notified even with the dashboard closed.

</details>
