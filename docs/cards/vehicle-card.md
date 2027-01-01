---
title: M3 Vehicle Card
type: m3-vehicle-card
category: household
display: Vehicle
summary: One car — charge or tank, range, lock, location, alerts and actions — for any integration, electric, combustion or hybrid
table_order: 19
section_order: 50
---

One car on one card. It knows no manufacturer, only meanings — a battery, a
range, whether it is charging, the lock, where it stands — and every one of
them is a slot you fill with an entity or a template. A slot left empty is a
block that is not drawn, so a name and a battery make a whole card.

<img src="docs/images/vehicle-card.png" alt="Vehicle Card — the truck charging at 62 %, driving at 48 %, and parked with a door open at 29 %" width="440">

**The truck.** An electric vehicle is drawn as a pickup with its battery in the
floor. The color follows the charge: red when low, then orange, yellow and
green, up to teal when full. Plugged in, a cable runs to the truck, and while it
charges the current flows along it. Driving, the wheels turn and the road moves.

Under the truck, one line says what matters most right now: an alert first,
then the charging power and time left, a low battery, or that all is good. Your
actions sit beside it as round buttons. Tap the lock to lock the truck;
unlocking asks first.

**The dash strip.** Map `battery_12v` or `odometer` and a slim strip appears
under the truck: the 12V battery as a small gauge in its own color, and the
distance driven as digits that roll like an odometer's. Tap either for its
details. At 40 % or less the 12V battery counts as low, and the line says so.

**The classic look.** `look: classic` brings back the bar and the wave, and
`fuel` and `hybrid` always use it. Parked, the charge is one line: a figure, a
bar and the range. Charging, it becomes the hero — a large figure over the suite's
wave, the charge limit marked on the track, and underneath what it means:
"11 kW · full at 18:40" and "Limit 80 %". The change between the two eases.

<details>
<summary>Configuration, examples & options</summary>

### Minimal

```yaml
type: custom:m3-vehicle-card
name: Family car
energy:
  battery: sensor.car_battery
```

### Electric, everything mapped

```yaml
type: custom:m3-vehicle-card
name: Family car
energy:
  battery: sensor.car_battery
  range: sensor.car_range
  charging: binary_sensor.car_charging
  plugged: binary_sensor.car_plug
  charge_power: sensor.car_charging_power
  charge_limit: number.car_charge_limit
  charge_end: sensor.car_charging_end
  capacity_kwh: 77
lock: lock.car
location: device_tracker.car
stale_after_minutes: 180
chips:
  - entity: binary_sensor.car_doors
    icon: mdi:car-door
  - entity: sensor.car_inside_temperature
    icon: mdi:thermometer
  - entity: sensor.car_tyre_pressure_front_left
    icon: mdi:car-tire-alert
    warn_below: 2.2
actions:
  - name: Pre-condition
    icon: mdi:air-conditioner
    primary: true
    entity: climate.car
    tap_action:
      action: toggle
  - icon: mdi:ev-plug-type2
    entity: switch.car_charging
    tap_action:
      action: toggle
      confirmation:
        text: Stop charging?
    visible:
      entity: binary_sensor.car_charging
  - icon: mdi:map-marker
    entity: device_tracker.car
alerts:
  - when:
      entity: binary_sensor.car_window_rear_left
    text: Rear left window open
    action:
      name: Lock
      entity: lock.car
      tap_action:
        action: perform-action
        perform_action: lock.lock
  - when:
      below: 20
    text: Battery low
```

### Electric pickup

Any integration works. Pick your own entities in the editor; the names below
are placeholders.

```yaml
type: custom:m3-vehicle-card
name: F-150 Lightning
energy:
  battery: sensor.truck_battery
  range: sensor.truck_range
  charging: binary_sensor.truck_charging
  plugged: binary_sensor.truck_plug
  charge_power: sensor.truck_charging_power
  charge_limit: number.truck_charge_limit
  capacity_kwh: 131
driving: sensor.truck_ignition
battery_12v: sensor.truck_12v_battery
odometer: sensor.truck_odometer
lock: lock.truck
location: device_tracker.truck
actions:
  - name: Climate
    icon: mdi:fan
    entity: switch.truck_remote_start
    tap_action:
      action: toggle
  - name: Map
    icon: mdi:map-marker
    entity: device_tracker.truck
alerts:
  - when:
      entity: binary_sensor.truck_doors
    text: Door open
```

### Combustion

```yaml
type: custom:m3-vehicle-card
name: Estate
icon: mdi:car-estate
drive: fuel
energy:
  fuel_level: sensor.estate_fuel_level
  fuel_range: sensor.estate_fuel_range
lock: lock.estate
location: device_tracker.estate
```

### Plug-in hybrid

Two slim bars, battery and tank, each with its own range. While the battery
charges, its bar becomes the wave.

```yaml
type: custom:m3-vehicle-card
name: Plug-in
drive: hybrid
energy:
  battery: sensor.phev_battery
  range: sensor.phev_electric_range
  charging: sensor.phev_charging_status
  fuel_level: sensor.phev_fuel_level
  fuel_range: sensor.phev_fuel_range
```

### Templates

Every value slot takes an object as well as an entity id. `template` is
rendered live by Home Assistant and wins over `entity` for the value; `entity`
still supplies the timestamps and the more-info target.

```yaml
energy:
  battery: sensor.car_battery
  range:
    entity: sensor.car_range_miles
    template: "{{ (states('sensor.car_range_miles') | float(0) * 1.609) | round(0) }}"
    unit: km
  charging:
    entity: sensor.car_charging_state
    charging_states: [charging, fast_charging]
location:
  entity: device_tracker.car
  attribute: address
```

A slot object takes `entity`, `template`, `attribute`, `name`, `icon`, `unit`,
`warn_below` and `warn_above`.

### What the card never guesses

- **Unavailable is a dash, not 0 %.** The bar stays empty and grey, no
  threshold matches, no alert fires on it.
- **"Parked" needs a charging or plug sensor that says so.** Without one the
  subtitle names only the place.
- **The charge end** comes from `charge_end`. Without it the card estimates
  `(limit − battery) × capacity_kwh ÷ power` — but only when `capacity_kwh` is
  set, and it then says "full ≈ 18:40". Without either, it shows no time.
- **"Updated 3 min ago"** reads the battery's (or tank's) `last_reported`, which
  moves with every report, not only when the value changes. `last_updated`
  overrides it with a timestamp of your own.

- **"All good"** appears on the truck only when you have set up warnings and
  every entity behind them answers. Otherwise the line says when the car last
  reported.
- **"Driving"** needs the `driving` slot. It reads an ignition or a gear
  (`on`, `run`, `drive`, `reverse`), a binary_sensor, or a speed above 0.

### 12V battery and odometer

The strip works in both looks and for every `drive`. Set your own limit for the
12V battery with `warn_below`. A sensor in volts shows its value without a
gauge, and counts as low only if you set `warn_below`.

```yaml
battery_12v:
  entity: sensor.truck_12v_battery
  warn_below: 50
odometer: sensor.truck_odometer
```

On the truck a low 12V battery takes the line unless an alert of yours holds it
or the truck is charging, which tops up the 12V battery too. If you set a
`layout` of your own, add `strip` to it.

### Alerts

On the truck the first active alert takes the line beside the buttons, and any
others get a row each. In the classic look every alert is a row.

An alert row is drawn only while its condition holds. A condition uses the
suite's rule vocabulary — `value` (one or a list), `regex`, `above`, `below` —
plus `template` and `for_minutes`. A condition with only an `entity` holds
while that entity is on (open, unlocked, plugged in), and a condition with no
entity refers to the battery (the tank on `drive: fuel`). A list under `when`
means every condition must hold.

```yaml
alerts:
  - when:
      - entity: lock.car
        value: unlocked
        for_minutes: 10
      - entity: device_tracker.car
        value: home
    text: Unlocked at home for 10 minutes
    action:
      name: Lock
      entity: lock.car
      tap_action:
        action: perform-action
        perform_action: lock.lock
  - when:
      template: "{{ states('sensor.car_service_days') | int(99) < 14 }}"
    text: Service due soon
    severity: info
```

### Actions

On the truck every action is a round icon button, and one whose entity is on
turns blue. With no `actions` set, a mapped `location` gets a map button; set
`actions: []` for none.

In the classic look the first action can be `primary: true` — a wide tonal button with its name.
The others are round icon buttons; with no primary they share the row. Every
standard action works (`more-info`, `toggle`, `perform-action`, `navigate`,
`url`), `confirmation` included, and `hold_action` too. `entity` is the target
of a toggle or more-info, and a button whose entity is on (a switch, a climate)
shows it. `visible` takes the same conditions as an alert.

### Folding

`collapsible: true` folds the card to its header and charge. On the truck the
round chevron folds it, because the lock button locks. In the classic look, with a lock, the
lock pill is the fold button (with its chevron); without one, the round
chevron is. `collapse_blocks` names what folds (default: strip, chips,
actions, footer); alerts always stay. `default_collapsed`, `collapse_memory` and
`collapse_state_entity` work as on the other folding cards.

### Notifications

The editor can write a Home Assistant automation for up to four reasons:
**charging finished** (a real change, held a minute — not a dropout),
**battery or fuel below** a level, **unlocked for** some minutes, and an
evening **reminder** when the car is low and not plugged in. Only slots mapped
to an entity can be watched; a templated slot has nothing an automation could
trigger on.

### Options

| Option | Default | Description |
|---|---|---|
| `name` | "Vehicle" | Header |
| `look` | `truck` | `truck` or `classic`, for `drive: ev` |
| `icon` / `image` | `mdi:car` / – | Classic look: the icon, or a cut-out picture in its place |
| `drive` | `ev` | `ev`, `fuel` or `hybrid` — which energy slots the card expects |
| `energy.battery` / `energy.range` | – | Charge in %, electric range |
| `energy.charging` | – | A binary_sensor, or a sensor with `charging_states` (default `charging`, `on`, `true`) |
| `energy.plugged` | – | Tells "plugged in" from "parked" when not charging |
| `energy.charge_power` | – | kW; a sensor in W is converted |
| `energy.charge_limit` | – | The marker on the track and "Limit 80 %" |
| `energy.charge_end` | – | Timestamp; preferred over any estimate |
| `energy.capacity_kwh` | – | Enables the charge-end estimate |
| `energy.fuel_level` / `energy.fuel_range` | – | Tank in %, fuel range |
| `lock` | – | A lock, or a binary_sensor of class lock (on = unlocked) |
| `location` | – | device_tracker, person or a sensor naming the place |
| `driving` | – | Ignition, gear, a binary_sensor, or a speed (above 0 = driving) |
| `battery_12v` | – | 12V battery in % or volts; `warn_below` sets when it is low (default 40 %) |
| `odometer` | – | Distance driven, in the sensor's unit |
| `last_updated` | battery's last report | A timestamp of your own for the footer |
| `stale_after_minutes` | `0` (never) | After this long without a report the footer warns |
| `chips` | – | The suite's chips, plus `warn_below` / `warn_above` per chip |
| `chip_style` | `pill` | `pill` or `tile` |
| `actions` | – | Buttons — see above |
| `alerts` | – | Conditional rows — see above |
| `layout` | `[energy, strip, alerts, chips, actions, footer]` | Order and visibility of the blocks. The truck draws the footer only if you set a layout that lists it |
| `tap_action` | more-info of the battery | Header tap |
| `collapsible`, `collapse_blocks`, `default_collapsed`, `collapse_memory`, `collapse_state_entity` | – | Folding |
| `accent_color` | by charge (truck), green (classic) | A fixed color instead |
| `accent_opacity`, `text_color`, `secondary_text_color`, `card_background`, `glass_background`, `radius`, `corners`, `animation` | — | The usual shared appearance options |

Integration presets — one line that maps every slot for a given brand — are
not built yet. The slots are read in one place (`resolveVehicle`), so a preset
will be a function that fills the config before it gets there.

</details>
