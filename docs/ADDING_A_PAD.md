# Adding support for another walking pad

Zone2Pad talks to one pad model today: the UREVO URTM051. Other pads can be added with evidence of what their official app sends over Bluetooth. You can do the work with an AI coding agent (Claude Code, Codex or similar) that follows this page. A pull request that contains only the evidence (steps 1 and 2) is also welcome; a maintainer or an agent can write the driver from it.

A new pad is "experimental" until a second owner has confirmed it works.

## What you need

- The pad, its official Android app and an Android phone with USB debugging.
- A computer with `adb`, Python 3 and this repository checked out.
- A clear belt and the remote or power switch within reach for every test.

## Steps

### 1. Collect evidence

Give your agent [docs/evidence/PLAYBOOK.md](evidence/PLAYBOOK.md) and ask it to guide you through it. It records the official app's Bluetooth traffic action by action (connect, start, speed, incline, pause, resume, stop, remote keys) and writes `docs/evidence/<device>/runs/<date>-<n>/run.md`.

### 2. Redact and check

The run file must contain no Bluetooth addresses, serial numbers, system IDs or account data. The playbook's section 4 has two `rg` commands that must find nothing. The raw capture folder `raw/` is gitignored and must never be committed or attached to a pull request: it contains the whole phone's data.

### 3. Write the protocol notes

Create `docs/evidence/<device>/PAD_BLE.md` in the style of [the UREVO notes](evidence/urevo/PAD_BLE.md): channel, frames, notifications, quirks, each fact with the step of the run that shows it. Anything not seen in the run goes under "Unconfirmed".

### 4. Implement the profile

- Add `src/devices/ble/pads/<device>/<device>.ts` exporting a `PadProfile` (type in `src/devices/ble/pads/types.ts`). Use `urevo/urevo.ts` as the model.
- Add a spec next to it that checks every command frame and parses every notification frame copied from `run.md`.
- Register the profile in the `PAD_PROFILES` list in `src/devices/ble/pads/registry.ts`. The app picks it by the Bluetooth manufacturer and model strings the pad reports.
- Run `pnpm verify`.

### 5. Test on the real pad

With the belt clear: connect, start, change speed, pause, resume, stop, and unplug the pad's Bluetooth mid-workout. Write what you saw in the pull request. If something differs from the run, fix the profile or the notes, not the test.

## Rules for the agent

- Never invent frames. Every byte sent to a pad must come from the evidence run.
- Do not copy values from the UREVO notes into a new device's notes.
- Do not run commands on the pad that the official app didn't run.
- Stop and ask the user whenever a step's check fails.

## The pull request

Include `run.md`, the protocol notes, and (if you wrote it) the profile and its spec. Confirm in the description that the redaction commands found nothing and that `raw/` is not included.
