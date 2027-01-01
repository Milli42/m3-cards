---
title: M3 Unraid Card
type: m3-unraid-card
category: system
display: Unraid
summary: One Unraid server as its own hardware — CPU, RAM, NVMe and hard drives with their temperatures, and the parity check
table_order: 2.5
section_order: 20.5
---

One server on one card, drawn as its own hardware. Every reading sits on the
part it belongs to: usage and temperature on the processor, memory on its
modules, free space and temperature on up to two NVMe sticks and the main hard
drive, and the parity check on the parity drive.

<img src="docs/images/unraid-card.png" alt="Unraid Card — at rest, checking parity at 64 %, and with a hot CPU and hard drive" width="440">

**Color is heat.** Each part runs from teal through green to amber at its limit
and red beyond it. The processor, NVMe and hard drives have limits of their
own, and the line under the name says which part is hot.

**Fill is how much is in use.** The ring around the processor, the memory
modules, the chips on an NVMe stick and the ring around the hard drive. Pulses
run along the board faster the busier the processor is.

**Violet is parity.** While a check runs, a ring around the parity drive shows
how far it is and data runs between the two drives. The button starts or stops
the check, and asks first. Tap any part for its details.

<details>
<summary>Configuration, examples & options</summary>

```yaml
type: custom:m3-unraid-card
name: Unraid
cpu_usage: sensor.unraid_cpu_usage
cpu_temperature: sensor.unraid_cpu_temperature
ram_usage: sensor.unraid_ram_usage
nvme_temperature: sensor.unraid_nvme_temperature
nvme_free: sensor.unraid_nvme_free
nvme_size: 1000
nvme_2_temperature: sensor.unraid_nvme_2_temperature
hdd_temperature: sensor.unraid_disk1_temperature
hdd_free: sensor.unraid_disk1_free
hdd_size: 12000
parity_temperature: sensor.unraid_parity_temperature
parity_status: sensor.unraid_parity_status
parity_progress: sensor.unraid_parity_progress
parity_start: button.unraid_parity_check_start
parity_stop: button.unraid_parity_check_stop
```

The card knows no integration, only entities, so it works with whichever way
your server reaches Home Assistant. The names above are examples. Anything you
leave out is not drawn.

### How full a drive is

Free space alone does not say how full a drive is. Give the card either a
sensor with the used space in % (`nvme_used`, `hdd_used`) or the size of the
drive in GB (`nvme_size`, `hdd_size`), and it draws the fill. Without them it
shows the free space only.

### The parity check

A check counts as running when `parity_status` says so: `running`, `checking`,
`in progress`, `started`, `syncing`, or `on` for a binary sensor. Any other
word is shown as it is. With no status, a `parity_progress` between 0 and 100
counts as running.

`parity_start` and `parity_stop` take a button, a script or a switch. One
switch is enough for both. Without `parity_stop` the button goes away while a
check runs. For a service, write a full action instead:

```yaml
parity_start:
  action: perform-action
  perform_action: unraid_management_agent.parity_check_start
```

### Options

| Option | Default | Description |
|---|---|---|
| `name` | "Unraid" | Header |
| `cpu_usage` / `cpu_temperature` | – | Usage in %, temperature |
| `ram_usage` | – | In % |
| `nvme_temperature` / `nvme_free` | – | First NVMe drive |
| `nvme_used` / `nvme_size` | – | Used space in % as a sensor, or the size in GB |
| `nvme_2_…` | – | The same four for a second NVMe drive. Free space of both is added up |
| `hdd_name` | "Main" | Name of the hard drive |
| `hdd_temperature` / `hdd_free` / `hdd_used` / `hdd_size` | – | Main hard drive or array |
| `parity_temperature` | – | Parity drive |
| `parity_status` / `parity_progress` | – | Status as a word or a binary sensor, progress in % |
| `parity_start` / `parity_stop` | – | An entity to press, or an action |
| `parity_confirm` | `true` | Ask before starting or stopping |
| `cpu_hot` / `nvme_hot` / `hdd_hot` | `80` / `60` / `45` | Where a part counts as hot, in °C |
| `accent_color` | violet | The parity check's color |
| `text_color`, `secondary_text_color`, `card_background`, `glass_background`, `radius`, `corners`, `animation` | – | The usual shared appearance options |

</details>
