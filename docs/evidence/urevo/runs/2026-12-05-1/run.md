# Evidence run: urevo 2026-12-05-1

## Metadata

- Date, time and time zone: 2026-12-05, 12:50-13:26 CET (Europe/Vienna)
- Device model (as typed by the user): URTM051 (value from earlier notes, confirmed by the user)
- Advertised Bluetooth name: URTM051 (advertisement in the snoop log)
- Device firmware (if shown): firmware V90.08.15, hardware V002, software V03.01.03, manufacturer UREVO (read over `180a`, steps 1, 9a)
- Phone model and Android version: Galaxy S23 (SM-S911B), Android 17 (read over adb)
- Official app and version: Urevo 4.6.0 (confirmed over adb)
- Snoop log SHA-256: 029ca7c061c8aeab479e53f9ae2d55bc51a3b5d76b2256e7c90f69fe276cca2c
- Decoder (script and commit): `scripts/urevo/btsnoop_decode.py` and `gatt_map.py`, commit cbf69b1

## Setup

- Pad state before the run: powered and idle (requested before step 1, not separately reported)
- Phone: rebooted about 13:02 with the HCI snoop log Enabled (a Bluetooth off/on alone did not start the log); `btsnoop_hci.log` confirmed present in a 13:04 bug report. Urevo app not running at 13:06.
- Remote paired / used: paired (user)

## Steps

| # | Time | App action or remote key | Expected | Observed | Snoop timestamp |
|---|---|---|---|---|---|
| 1 | 13:07:21 | Open the Urevo app and connect | Connects, belt stays still | App connected; no visible pad reaction | 14:07:21.377 |
| 2 | 13:10 | Start (app) | Belt starts | Pad: countdown of about 3 s, no beep, then belt runs. App shows 1 km/h | 14:10:45.117 |
| 3 | 13:12:40 (up), 13:13:10 (down) | Speed up with + (5 taps to 1.5 km/h), then − back to 1.0 km/h (app) | Belt speed follows | Belt speed visibly changed with no delay, no beep; 1.5 then 1.0 km/h | 14:12:39.715 |
| 4 | 13:14:40 (up), 13:15:20 (down) | Incline up 3 taps, then down 3 taps (app) | Pad tilts and returns | Motor noise, visible tilt, about 1 s delay, no beep; app shows 3 then 0 | 14:14:40.232 |
| 5 | 13:16:20 | Pause (app) | Belt stops, session kept | Belt slowed with no delay, no beep; app shows an overlay with Resume and Stop | 14:16:20.023 |
| 6 | 13:17:10 | Resume (app overlay) | Belt restarts, session continues | Belt was fully stopped before; countdown 3 s, no beep, no delay after countdown; app shows 1 km/h, time and distance continued | 14:17:10.370 |
| 7 | 13:18:40 | Pause, then Stop on the overlay (app; Stop is only offered there) | Belt stops, session ends | Pad stopped already at Pause, no delay, no beep; overlay with Stop and Resume, user tapped Stop; app then shows a workout summary | 14:18:40.395 |
| 8 | 13:19:53 | Disconnect: swipe the app away | Disconnects, belt stays still | Pad showed its blue LEDs | 14:19:58.110 |
| 9a | 13:21:15 | Reopen the app (autoconnect) | Connects, belt stays still | Autoconnected; pad showed blue LEDs again | 14:21:19.112 |
| 9b | 13:22:02 | Start on the remote (2 clicks; the first only wakes the remote, which then connects) | Belt starts | Same countdown as an app start; app shows "activity detected. do you want to record the training?" | 14:22:04.878 |
| 9c | 13:23:40 | Pause on the remote (2 clicks; the first wakes and connects the remote) | Belt stops, session kept | Belt slowed to a halt, nothing else; app prompt stayed | 14:23:40.722 |
| 9d | 13:25:20 | Stop on the remote (long click), belt already paused | Session ends | No pad reaction; app prompt disappeared and the app shows only "connected" | 14:25:24.782 |

## Decoded frames

Frames are copied from the decoder output. The phone logs local time and the decoder adds the UTC offset again, so snoop times are 1 h ahead of the step times.

### Step 1

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:07:22.728 | fff1 CCCD | `01 00` | subscribe fff1 |
| app -> pad 14:07:22.750 | fee1 CCCD | `01 00` | subscribe fee1 |
| app -> pad 14:07:23.424 | fff2 | `02 51 0b 03` | status query |
| pad -> app 14:07:23.758 | fff1 | `02 51 00 00 0b 03` | status: idle |
| app -> pad 14:07:23.780 | fff2 | `02 50 03 09 03` | info query 03 |
| pad -> app 14:07:23.902 | fff1 | `02 50 03 8c 00 5e 67 03` | reply |
| app -> pad 14:07:23.908 | fee2 | `5a a5 01 03 00 01 10 00 00 cc 76` | query on fee2 |
| pad -> app 14:07:23.996 | fee1 | `5a a5 03 01 00 01 10 0c 00 00 17 00 00 00 00 00 00 00 00 00 00 2a 87` | reply |
| app -> pad 14:07:24.197 | fff2 | `02 40 02 18 03` | query 40 02 |
| pad -> app 14:07:24.292 | fff1 | `02 40 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 18 03` | reply, all zero |
| app -> pad 14:07:24.774 | fff2 | `02 50 02 08 03` | info query 02 |
| pad -> app 14:07:24.864 | fff1 | `02 50 02 3c 0a c2 03` | reply |
| pad -> app 14:07:25.558 | fff1 | `02 51 00 00 0b 03` | status: still idle |

### Step 2

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:10:45.117 | fff2 | `02 53 01 00 00 08 07 00 00 00 00 39 03` | start |
| pad -> app 14:10:45.206 | fff1 | `02 53 01 03 0d 03` | start reply |
| pad -> app 14:10:45.994 | fff1 | `02 51 02 03 0c 03` | countdown 3 |
| pad -> app 14:10:46.901 | fff1 | `02 51 02 02 0f 03` | countdown 2 |
| pad -> app 14:10:47.832 | fff1 | `02 51 02 01 0e 03` | countdown 1 |
| pad -> app 14:10:48.762 | fff1 | `02 51 03 0a 00 00 00 00 00 00 00 00 00 00 01 08 07 34 03` | running, 1.0 km/h |
| app -> pad 14:10:49.222 | fff2 | `02 53 02 0a 00 05 03` | set 1.0 km/h, incline 0 |
| pad -> app 14:10:49.316 | fff1 | `02 53 02 0a 00 05 03` | reply |

### Step 3

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:12:39.715 | fff2 | `02 53 02 0b 00 3a 03` | set 1.1 |
| pad -> app 14:12:39.807 | fff1 | `02 53 02 0a 00 05 03` | reply, previous setting |
| pad -> app 14:12:40.442 | fff1 | `02 51 03 0b 00 70 00 03 00 36 00 01 00 00 01 08 07 43 03` | running 1.1 |
| app -> pad 14:12:41.087 | fff2 | `02 53 02 0c 00 3b 03` | set 1.2 |
| app -> pad 14:12:42.872 | fff2 | `02 53 02 0d 00 38 03` | set 1.3 |
| app -> pad 14:12:44.272 | fff2 | `02 53 02 0e 00 39 03` | set 1.4 |
| app -> pad 14:12:45.890 | fff2 | `02 53 02 0f 00 3e 03` | set 1.5 |
| pad -> app 14:12:46.832 | fff1 | `02 51 03 0f 00 76 00 03 00 3a 00 01 00 00 01 08 07 7d 03` | running 1.5 |
| app -> pad 14:13:10.254 | fff2 | `02 53 02 0e 00 39 03` | set 1.4 |
| app -> pad 14:13:11.125 | fff2 | `02 53 02 0d 00 38 03` | set 1.3 |
| app -> pad 14:13:11.961 | fff2 | `02 53 02 0c 00 3b 03` | set 1.2 |
| app -> pad 14:13:12.715 | fff2 | `02 53 02 0b 00 3a 03` | set 1.1 |
| app -> pad 14:13:13.479 | fff2 | `02 53 02 0a 00 05 03` | set 1.0 |
| pad -> app 14:13:14.312 | fff1 | `02 51 03 0a 00 92 00 04 00 4b 00 01 00 00 01 08 07 0a 03` | running 1.0 |

### Step 4

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:14:40.232 | fff2 | `02 53 02 0a 0a 33 03` | set incline byte 0x0a (app 1) |
| pad -> app 14:14:40.376 | fff1 | `02 51 03 0a 0a e8 00 06 00 76 00 01 00 00 01 08 07 87 03` | running, incline byte 0x0a |
| app -> pad 14:14:41.745 | fff2 | `02 53 02 0a 14 29 03` | set 0x14 (app 2) |
| app -> pad 14:14:43.254 | fff2 | `02 53 02 0a 1e 27 03` | set 0x1e (app 3) |
| pad -> app 14:14:44.012 | fff1 | `02 51 03 0a 1e ec 00 06 00 78 00 01 00 00 01 08 07 ad 03` | running, incline byte 0x1e |
| app -> pad 14:15:20.916 | fff2 | `02 53 02 0a 14 29 03` | set 0x14 |
| app -> pad 14:15:22.618 | fff2 | `02 53 02 0a 0a 33 03` | set 0x0a |
| app -> pad 14:15:24.215 | fff2 | `02 53 02 0a 00 05 03` | set 0 |
| pad -> app 14:15:25.206 | fff1 | `02 51 03 0a 00 15 01 08 00 8c 00 01 00 00 01 08 07 43 03` | running, incline 0 |

### Step 5

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:16:20.023 | fff2 | `02 53 0a 07 03` | pause |
| pad -> app 14:16:20.099 | fff1 | `02 53 0a 07 03` | reply |
| pad -> app 14:16:20.156 | fff1 | `02 51 04 0a 00 4c 01 09 00 a7 00 01 00 00 01 08 07 37 03` | slowing, 1.0 |
| pad -> app 14:16:21.064 | fff1 | `02 51 04 06 00 4c 01 09 00 a7 00 01 00 00 01 08 07 33 03` | slowing, 0.6 |
| pad -> app 14:16:21.976 | fff1 | `02 51 04 03 00 4c 01 09 00 a7 00 01 00 00 01 08 07 3c 03` | slowing, 0.3 |
| pad -> app 14:16:22.906 | fff1 | `02 51 0a 00 00 4c 01 09 00 a7 00 01 00 00 01 08 07 33 03` | paused |

### Step 6

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:17:10.370 | fff2 | `02 53 09 06 03` | resume |
| pad -> app 14:17:10.468 | fff1 | `02 51 0a 00 00 4c 01 09 00 a7 00 01 00 00 01 08 07 33 03` | still paused |
| pad -> app 14:17:11.374 | fff1 | `02 51 02 03 0c 03` | countdown 3 |
| pad -> app 14:17:12.315 | fff1 | `02 51 02 02 0f 03` | countdown 2 |
| pad -> app 14:17:13.215 | fff1 | `02 51 02 01 0e 03` | countdown 1 |
| pad -> app 14:17:14.145 | fff1 | `02 51 03 0a 00 4c 01 09 00 a7 00 01 00 00 01 08 07 36 03` | running, counters kept |

### Step 7

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:18:40.395 | fff2 | `02 53 0a 07 03` | pause |
| pad -> app 14:18:40.469 | fff1 | `02 53 0a 07 03` | reply |
| pad -> app 14:18:41.104 | fff1 | `02 51 04 07 00 a3 01 0c 00 d1 00 02 00 00 01 08 07 b5 03` | slowing |
| pad -> app 14:18:42.945 | fff1 | `02 51 0a 00 00 a3 01 0c 00 d1 00 02 00 00 01 08 07 b4 03` | paused |
| app -> pad 14:18:45.408 | fff2 | `02 53 03 0c 03` | stop |
| pad -> app 14:18:45.510 | fff1 | `02 53 03 0c 03` | reply |
| pad -> app 14:18:45.689 | fff1 | `02 51 01 00 00 a3 01 0c 00 d1 00 02 00 00 01 08 07 bf 03` | state 01 after stop |
| pad -> app 14:18:50.265 | fff1 | `02 51 00 00 0b 03` | idle |

### Step 9a

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| app -> pad 14:21:21.092 | fff2 | `02 51 0b 03` | status query |
| pad -> app 14:21:22.146 | fff1 | `02 51 00 00 0b 03` | idle |

### Step 9b

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| pad -> app 14:22:04.878 | fff1 | `02 53 01 03 0d 03` | unsolicited start notification |
| pad -> app 14:22:05.146 | fff1 | `02 51 02 03 0c 03` | countdown 3 |
| pad -> app 14:22:07.894 | fff1 | `02 51 03 0a 00 00 00 00 00 00 00 00 00 00 00 00 00 04 03` | running, bytes 14-16 zero |

### Step 9c

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| pad -> app 14:23:40.722 | fff1 | `02 53 0a 07 03` | unsolicited pause notification |
| pad -> app 14:23:41.264 | fff1 | `02 51 04 08 00 5c 00 02 00 2d 00 01 00 00 00 00 00 b3 03` | slowing |
| pad -> app 14:23:43.125 | fff1 | `02 51 0a 00 00 5c 00 02 00 2d 00 01 00 00 00 00 00 bd 03` | paused |

### Step 9d

| Direction and snoop time | Characteristic | Hex | Meaning |
|---|---|---|---|
| pad -> app 14:25:24.782 | fff1 | `02 53 03 0c 03` | unsolicited stop notification |
| pad -> app 14:25:25.668 | fff1 | `02 51 01 00 00 5c 00 02 00 2d 00 01 00 00 00 00 00 84 03` | state 01 after stop |
| pad -> app 14:25:29.299 | fff1 | `02 51 00 00 0b 03` | idle |

### Step 8

No ATT frames. HCI disconnection complete at 14:19:58.110, reason `0x16` (terminated by the phone).

## Conclusions

Only what this run proves, each with step numbers.

- The app controls the pad over `fff2` (writes) and `fff1` (notifications). It subscribes to `fff1` and `fee1` only and writes nothing to the FTMS service (steps 1-9a).
- Connecting did not start the belt: no start write, state stayed `00` (steps 1, 9a).
- Status frame `02 51`: byte 2 is the state (`00` idle, `02` countdown with byte 3 counting 3, 2, 1, `03` running, `04` slowing, `0a` paused, `01` for about 4 s after stop); while running or slowing byte 3 is speed in 0.1 km/h (steps 2, 3, 5, 7, 9).
- Byte 4 is incline: `0a`, `14`, `1e` where the app shows 1, 2, 3 (step 4).
- Bytes 5-6 (little endian) are belt time in seconds: 332 at resume matches start 14:10:48 to pause 14:16:20, and does not advance while paused (steps 2, 5, 6).
- App commands: start `02 53 01 00 00 08 07 00 00 00 00 39 03` (step 2), set speed and incline `02 53 02 <speed> <incline> <checksum> 03` (steps 2-4), pause `02 53 0a 07 03` (steps 5, 7), resume `02 53 09 06 03` (step 6), stop `02 53 03 0c 03` (step 7).
- Resume gets no `02 53 09` reply: the pad shows it only in status, countdown about 1 s after the write (step 6).
- The `02 53 02` reply carries the setting from before the write (steps 3, 4).
- Remote start, pause and stop reach the connected app as `02 53 01`, `02 53 0a` and `02 53 03` notifications on `fff1`; the app wrote nothing to `fff2` during them (steps 9b-9d).
- After the app's start, status bytes 15-16 read `08 07`, the same bytes the start write carries; after the remote start bytes 14-16 are zero (steps 2, 9b).

## Unconfirmed

- Bytes 7-8 as distance in 10 m units, bytes 9-10 as energy, and the meaning of bytes 11-12 and 14.
- `08 07` (1800) in the start write: the user reports it is the app's default training time of 30 min, left in place for this run. No step shows the pad stopping at it.
- Meaning of the `02 50 02`, `02 50 03`, `02 40 02` and `fee2`/`fee1` exchanges.
- The reconnect at 14:21:17.690 dropped after 177 ms (reason `0x3e`) and the retry at 14:21:19.112 held; cause unknown.
- Why the remote needs a wake click before each action (user observation, steps 9b, 9c); the remote's own link is not visible in this log.

## Redaction log

| Removed | Why |
|---|---|
| Pad and phone Bluetooth addresses | Addresses |
| Read of `2a25` (serial number) | Serial number |
| Read of `2a23` (system ID) | Can encode the address |
| All traffic of other devices; the raw log and bug reports stay in `raw/` | Other devices and account data |
