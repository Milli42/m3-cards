---
title: M3 Blinds Overview Card
type: m3-blinds-overview-card
category: light
display: Blinds Overview
summary: Area or individual blind tiles with live positions and cover controls in a popup
table_order: 4.6
section_order: 36.6
---

See your blinds at a glance, grouped by Home Assistant area or shown as individual tiles. In the default room view, tap a room tile to close its blinds if any are open, even partly, or open them if they all report closed. A room with an unavailable blind will not open as a group until all its blinds report closed. Each tile fills up to how far open its blinds are. Drag sideways on a tile to move the blinds that accept a position; the command goes out when you let go. Swiping up or down still scrolls the page. Press and hold the tile to open a popup for individual blinds without moving them. In individual view, tapping a blind opens its controls directly.

The popup offers Open, Stop, Close, and a position slider only when the selected cover supports them. The slider also needs a reported position. Home Assistant uses `0%` for fully closed and `100%` for fully open.

<img src="docs/images/blinds-overview-card.png" alt="Blinds Overview Card" width="440">

```yaml
type: custom:m3-blinds-overview-card
```

Automatic discovery includes visible `cover` entities with the `blind`, `shade`, `shutter`, or `curtain` device class. Covers without an area are grouped under **No area**. Use the visual editor's cover picker or `include_entities` to limit the list, including a Matter cover that has no window-covering device class.

```yaml
type: custom:m3-blinds-overview-card
name: Kitchen Blinds
include_entities:
  - cover.kitchen_blind
```

| Option | Default | Description |
| --- | --- | --- |
| `view` | `rooms` | `rooms` groups by area; `entities` shows one tile per blind. |
| `include_entities`, `exclude_entities` | — | Allow or exclude selected `cover` IDs. An empty allow list restores automatic discovery. |
| `include_area`, `exclude_area` | — | Filter by Home Assistant area IDs. |
| `include_labels`, `exclude_labels` | — | Filter by entity or device label IDs. |
| `include_state`, `exclude_state` | — | Filter by raw Home Assistant state, e.g. `open` or `unavailable` (YAML). |
| `name`, `icon`, `show_header` | `Blinds Overview`, blinds icon, `true` | Header appearance. |
| `glass_background`, `card_background`, `accent_color`, `text_color`, `secondary_text_color`, `radius`, `corners`, `animation` | — | Standard card appearance options. |
