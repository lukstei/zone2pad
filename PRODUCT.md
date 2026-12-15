# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo home user performing Zone 2 walking workouts on a walking pad—either at a standing desk or as dedicated indoor cardio—using a desktop browser.

## Product Purpose

Keep the user's heart rate steadily inside Zone 2 (`z1z2` to `z2z3` bpm) during a timed walking workout without manual speed fiddling, while tracking session telemetry and long-term aerobic progress at a fixed incline.

Success means:
- Starting a workout requires minimal setup once heart-rate zone thresholds and resting heart rate are configured.
- The controller smoothly ramps belt speed within comfortable acceleration limits to hold heart rate near the Zone 2 center without chasing beat-to-beat sensor noise or overshooting through physiological HR lag.
- Longitudinal workout history shows whether average steady-state Zone 2 speed at a given incline improves over time.

## Positioning

Closed-loop heart-rate Zone 2 pacing for consumer walking pads directly in the browser—using smoothed HR plus short-horizon trend prediction (`45 s` lead) and acceleration-limited speed actuation (`0.1 km/h/s`)—with zero accounts, cloud sync, or companion mobile apps.

## Operating Context

- **Environment:** Desktop browser supporting Web Bluetooth (Chrome/Edge) paired with a BLE walking pad and a BLE heart-rate monitor; mock pad and mock HRM modes allow full offline testing and simulation without hardware.
- **Physical distance & attention:** Often viewed while walking at a standing desk or from 1–2 meters away; key live telemetry (heart rate, zone state, speed, incline, elapsed/remaining time, distance) and disconnection/dropout warnings must be readable at a glance.
- **Workout ritual:** Configure Zone 1/2 and Zone 2/3 bpm thresholds and resting heart rate (stored with every session, so history keeps the values it was run with) -> connect walking pad and HRM (or use mock devices) -> set duration, start speed, fixed incline, and warm-up duration -> run warm-up (ends on timer or early when HR reaches the top of Zone 2) -> closed-loop speed control every `10 s` with `1 s` smooth actuation ticks -> pause/resume or stop -> review sessions in History (net fitness index, first-vs-second-half net index drift, both measured from zone-2 entry, 5-session rolling mean; series are grouped by incline and calibration), with JSON export/import for backup.

## Capabilities and Constraints

- **Devices & protocols:** Supports the UREVO URTM051 walking pad (identified by its Device Information manufacturer and model; FTMS `0x1826` plus UREVO `0xfff0`/`fff1`/`fff2`) plus standard BLE Heart Rate Service (`0x180d`) monitors; automatically detects whether the connected pad supports incline and blocks non-zero incline targets when unsupported.
- **Safety & fault handling:**
  - Speed is held constant if the heart-rate signal is lost or the HRM disconnects mid-workout.
  - Belt speed and incline changes are ramp-limited (`0.1 km/h/s` speed, `0.4 %/s` incline) and capped per `10 s` decision (`0.2 km/h`).
  - Session state persists across page reloads (`localStorage`); after a reload the app silently reconnects the last picked pad and HRM (by saved Web Bluetooth device id) and resumes a running session once the pad is back; if that fails, the user reconnects explicitly. Disconnect forgets the device; Connect always opens the browser chooser, so switching devices is Disconnect/Connect.
  - Stopping saves finished session samples to history before sending the pad stop command so a hardware error cannot lose recorded data.
- **Local-first storage:** Settings, active session, mock device state, and workout history live in browser `localStorage` with optional Chrome/Edge File System Access auto-sync to a user-chosen local JSON file (with handle persistence in IndexedDB) plus manual JSON export and destructive-replace import (blocked while a workout is active). No backend, authentication, or telemetry server exists.
- **Current routes:** `/live` (active telemetry, HR/speed chart, workout & device controls), `/history` (fitness progress chart per incline, workout table, session inspection, export/import), `/debug` (raw device/controller/store state and mock HRM dropout toggle).

## Evidence on Hand

- **Implemented domain logic & tests:** Closed-loop pacing (`src/domain/adjust.ts`), warm-up rules (`src/domain/warmup.ts`), zone classification (`src/domain/zones.ts`), progression metrics (`src/stores/selectors.ts`), BLE FTMS/UREVO & HRM adapters (`src/devices/ble/`), and mock simulation (`src/devices/mock/`), backed by unit tests (`*.spec.ts`).
- **Absences (must not be fabricated):** No user testimonials, clinical/medical claims, multi-user profiles, cloud backup, or external analytics exist.

## Product Principles

1. **Pacing stability over reactivity:** Respect physiological HR lag (~30–60 s); smooth noise, look ahead conservatively, and never jolt the walker's stride.
2. **Fail safe on sensor or link loss:** When HR drops or BLE disconnects, hold steady or wait for explicit reconnection rather than guessing or accelerating.
3. **Glanceable under motion:** Present critical live state, zone status, and connection alerts so they are legible mid-walk from desk or 1–2 m distance.
4. **Local-first ownership:** Keep all configuration and workout history on the user's machine with transparent JSON export/import and zero account friction.

## Accessibility & Inclusion

- Primary live metrics and connection/signal-loss alerts must remain readable at a glance while walking (1–2 m viewing distance or alongside desk work).
- Interactive controls (workout inputs, start/pause/stop, device toggles, history rows, training settings dialog) must remain keyboard-accessible.
