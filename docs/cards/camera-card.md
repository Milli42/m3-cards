---
title: M3 Camera Card
type: m3-camera-card
category: presence
display: Camera
summary: Cameras behind buttons, each opening one or more, with a shutter between them — only the open ones are loaded
table_order: 4.5
section_order: 49.5
---

A row of buttons and one picture. Each button opens one or more cameras, and
only those are loaded: the cameras behind the other buttons have no connection
at all until you tap them.

<img src="docs/images/camera-card.png" alt="Camera Card — two cameras behind one button, the shutter between buttons, the camera controls, and the light theme with motion behind another button. The scenes are drawn." width="440">

**A shutter closes and opens** on the way from one button to the next. Tap the
chosen button again to close its cameras.

**Two cameras behind one button** share the picture: one large, one in the
corner. Tap the small one to swap them, without reconnecting.

**Pinch to zoom, drag to look around,** double tap to zoom in and back. A wide
picture, such as that of a 180° camera, fills the frame, and a small bar shows
which part of it you see. Pinch it smaller for the whole picture. Each device
remembers the view of each camera. Cameras that the WebRTC Camera integration
plays zoom the way that integration does.

**The controls stay out of the way** until you tap the button with the arrows:
pan, tilt, zoom and home, sound, full screen, and your own shortcuts. The
button on the picture takes a snapshot.

**The dot tells the truth.** It is red while new pictures arrive, turns into a
spinner when they stop, and the card says "No signal" when none come for 20
seconds. A button whose camera sees motion pulses in amber.

<details>
<summary>Configuration, examples & options</summary>

Any `camera` entity works, with nothing else to install: Home Assistant's own
player shows it, as it does in the dashboards. Only a go2rtc stream name or
address (`url`) needs the [WebRTC Camera](https://github.com/AlexxIT/WebRTC)
integration.

```yaml
type: custom:m3-camera-card
groups:
  - name: Dogs
    icon: mdi:dog
    cameras:
      - camera.dog_yard
  - name: House
    icon: mdi:home
    cameras:
      - entity: camera.front_yard
        name: Front yard
        motion: binary_sensor.front_yard_motion
        # Only for a camera whose buttons are not found by themselves
        ptz:
          left: button.front_yard_ptz_left
          right: button.front_yard_ptz_right
          up: button.front_yard_ptz_up
          down: button.front_yard_ptz_down
          stop: button.front_yard_ptz_stop
      - entity: camera.back_yard
        name: Back yard
```

**Pan, tilt and zoom** show up by themselves when the camera's device has such
buttons, as Reolink cameras do. Zoom also works through the camera's zoom slider.
For a camera without a zoom of its own, the zoom buttons enlarge the picture.

**Zooming in looks blurry?** Reolink cameras start with their small "Fluent"
stream. The "Clear" one is sharper but heavier: enable its camera entity on the
device's page, then use it here. Not every browser plays it.

### From a WebRTC Camera card

A camera takes every option of a WebRTC Camera card, such as `url`, `mode`,
`media`, `server`, `poster` or `digital_ptz`. Copy what stands in your card into
an entry under `cameras`. With one of these options the WebRTC Camera integration
plays the camera, if it is installed. `ptz` and `shortcuts` work as they are, and this card
draws their buttons itself. `${…}` templates inside `ptz` are not supported.

### Options

| Option | Default | Description |
|---|---|---|
| `groups` | – | The buttons, in order |
| `start` | `first` | `first` loads the first button by itself, `closed` waits for a tap |
| `aspect_ratio` | `16:9` | Shape of the picture |
| `fit` | `cover` | `cover` fills the picture, `contain` shows all of it with bars |
| `accent_color` | blue | Color of the chosen button |
| `text_color`, `secondary_text_color`, `card_background`, `glass_background`, `radius`, `corners`, `animation` | – | The usual shared appearance options |

**Each button (`groups`)**

| Option | Default | Description |
|---|---|---|
| `name` | first camera's name | Shown while the button is chosen |
| `icon` | `mdi:cctv` | |
| `cameras` | – | One or more cameras, each as an entity id or with the options below |

**Each camera (`cameras`)**

| Option | Default | Description |
|---|---|---|
| `entity` / `url` | – | Camera entity, or a stream name from go2rtc |
| `name` | entity's name | |
| `motion` | – | One or more sensors that mark the button while they are `on` |
| `player` | `auto` | `ha` for Home Assistant's own player, `webrtc` for the WebRTC Camera integration. `auto` takes `ha` unless there is a `url` or an option only the other one knows |
| `muted` | `true` | `false` starts with sound, where the browser allows it |
| `ptz` | – | `left`, `right`, `up`, `down`, `zoom_in`, `zoom_out`, `home`: a button, script or switch each. `stop` is pressed when you let go. `zoom` takes a `number` instead of the two zoom buttons. Left out, they are found on the camera's device; `false` hides them. Or the `ptz` block of a WebRTC Camera card |
| `shortcuts` | – | Extra buttons with `name`, `icon` and `service` (with `service_data`) or `more_info` |
| `snapshot` | saves the picture | An action to run instead, such as `camera.snapshot` |
| anything else | – | Goes to the WebRTC Camera card |

</details>
