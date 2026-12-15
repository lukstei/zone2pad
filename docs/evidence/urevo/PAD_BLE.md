# UREVO pad BLE protocol

Current facts about the UREVO URTM051 (firmware V90.08.15). The profile in code is `src/devices/ble/pads/urevo/urevo.ts`. Sources, newest first; a newer one wins:

- Run [2026-12-05-1](runs/2026-12-05-1/run.md): the official app and the remote ("step n" below).

## Channel

- Commands are written to `fff2`, notifications come from `fff1` (service `fff0`). The official app writes nothing to the FTMS service, and neither do we (steps 1-9a). The `2AD9` control point works only in some pad states (Issues 7, 8, 15).
- Handshake: `02 51 0b 03`, then `02 50 03 09 03`. Without it `fff1` stays silent.
- Frames: `02 53 <op> <payload> <chk> 03`, `chk = ((0x53 + op + sum(payload)) & 0xff) ^ 0x5a`. A wrong `chk` is silently ignored.
- `2ACC` (features) and `2AD4` (speed range) are read at connect. `2AD4` advertises a minimum of 1.0 km/h, but the pad takes 0.1.
- Never write to the vendor service `5833ff01` (firmware update).

## Commands

| Command | Frame | Reply on `fff1` | Source |
|---|---|---|---|
| start (8 zero bytes: no time limit) | `02 53 01 00 00 00 00 00 00 00 00 0e 03` | `02 53 01 …` | |
| set speed (0.1 km/h) and incline (0.1 %) | `02 53 02 <speed> <incline> <chk> 03` | `02 53 02 …` with the previous setting | steps 2-4 |
| pause | `02 53 0a 07 03` | `02 53 0a 07 03` | steps 5, 7 |
| resume | `02 53 09 06 03` | none; status goes `0a`, `02` about 1 s later, `03` | step 6 |
| stop | `02 53 03 0c 03` | `02 53 03 0c 03` | step 7 |

- A rejected command gets no reply.
- Start payload bytes 2-3 (u16 LE, seconds) are a time limit. The official app sends its training time there: `08 07` = 1800 s for its 30 min default (step 2; meaning of the value per the user). The pad stopped itself one second after the value in status bytes 15-16 when a short frame left stale data there. A stop at the app's 30 min has not been observed. The other payload bytes are unknown.
- A short payload is not zero-filled by the pad: always send all 8 bytes.
- A start right after a stop (status `01`) is ignored; it works at `00`.
- The official app offers Stop only after Pause (step 7). A direct stop on a running belt works too: `04`, `01`, `00` within about 10 s (2026-12-01 19:52).
- Speed 0.1 to 6.0 km/h, reached on `fff2`; a rejection of 6.1 was only measured over `2AD9`. Incline in whole percent only; fractions are acked and ignored.
- The belt starts and resumes at 1.0 km/h after a 3 s countdown without a beep (steps 2, 6).

## Status frames (`02 51 <status> …`)

- `00` idle, `01` stopped (about 4 s after a stop), `02` countdown (byte 3 counts 3, 2, 1), `03` running, `04` slowing, `0a` paused.
- Idle and countdown frames are 6 bytes (`02 51 00 00 0b 03`; countdown `02 51 02 <n> <chk> 03`, steps 2, 6, 9b). Running, slowing, paused and stopped frames are 19 bytes:

| Bytes | Meaning | Source |
|---|---|---|
| 3 | speed, 0.1 km/h | steps 2, 3 |
| 4 | incline, 0.1 % | step 4, old notes |
| 5-6 | belt time, s (u16 LE); stands still while paused and continues after a resume | steps 5, 6 |
| 7-8 | distance, 10 m (confirmed in the old notes, not in the run) | old notes |
| 14 | `01` after an app start with a training time, `00` after a remote start; meaning unknown | steps 2, 9b |
| 15-16 | the time limit from the start frame, `00 00` after a remote start | steps 2, 9b |

- A resume keeps the pad's counters and bytes 14-16 (step 6).
- A paused pad ended the pause by itself after 10 min (`0a`, `01`, `00`; seen once, 22:39:47 to 22:49:47).

## Remote

- Start, pause and stop reach a connected client as unsolicited `02 53 01`, `02 53 0a` and `02 53 03` (steps 9b-9d).
- A sleeping remote needs a wake click before it acts (user observation, steps 9b, 9c). Stop is a long press.
- The remote is paired permanently to its pad.

## Self-start incidents

Three times so far the belt started with nobody near it. Cause not established.

- A Urevo app start like the captured one is very unlikely: it leaves bytes 14-16 = `01 08 07` and sets a 30 min limit. The 2026-12-05 start showed `00 00 00` and had run 2934 s; the 2026-12-01 one ran about 87 min. An app start without a training time has not been captured and might send zeros.
- Connecting did not start the belt, including the app's autoconnect (steps 1, 9a). Step 9a came about 2.5 min after a stop; the idle time before step 1 was not recorded, so neither shows what a connect does after hours of idle.
- The 2026-12-05 frame matches a remote start (bytes 14-16 zero, 1.0 km/h, silent countdown). Our own start gives the same bytes, but the Mac logs ruled it out. A start from inside the pad could not be told apart.
- A forgotten pause is an unlikely source, as the pause ends by itself.
- Remaining suspects: the remote or the pad. Test: remove the remote's batteries when away. A further self-start then rules out the remote. Unplug the pad when away otherwise.

## Unconfirmed

- The `02 50 02`, `02 40 02` and `fee2`/`fee1` exchanges of the official app. We send none of them.
- Our app on the real pad without the `00` request on `2AD9`, and resume sent by our app, after an app pause or a remote pause.
- Whether a resumed session stops at the time limit it carries over, e.g. one paused in the official app with a training time.
- Bytes 9-12 (bytes 9-10 likely energy).
