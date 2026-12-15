# Evidence playbook

How to record what a walking pad's official Android app says over Bluetooth. Works for any device. Follow it as an agent guiding a user, or by hand.

Rules:

- One step at a time. Do not start the next step until its check passes.
- Record what was observed. A guess goes under "Unconfirmed".
- Stand off the belt unless a step says otherwise, and keep the remote or power switch within reach.
- Raw captures and bug reports contain the whole phone's data. They stay in `raw/` (gitignored) and are never committed.

## 0. Identify the device

Ask the user to type these. Do not offer values from earlier notes or runs for them to confirm. Versions may be read over `adb` once the phone is connected.

1. The device model name, exactly as printed on the device or shown in the app.
2. The phone model and Android version.
3. The official app's name and version.

The folder name `<device>` is the brand or model name in lowercase with `-` for spaces. Confirm it with the user. Create `docs/evidence/<device>/runs/<date>-<n>/raw/` and copy [TEMPLATE.md](TEMPLATE.md) to `docs/evidence/<device>/runs/<date>-<n>/run.md`.

Check: `run.md` exists with the metadata filled in.

## 1. Turn on the Bluetooth log

1. Enable developer options (Settings, About phone, tap "Build number" seven times).
2. In developer options set "Enable Bluetooth HCI snoop log" to **Enabled**, not "Filtered".
3. Reboot the phone so a new log starts. Turning Bluetooth off and on is not enough: some phones keep the stack running.
4. Connect the phone by USB or wireless debugging and allow debugging. A reboot can switch wireless debugging off.

Check: `adb bugreport raw/check.zip` contains a `btsnoop_hci.log` written after the reboot (on Samsung: `FS/data/log/bt/btsnoop_hci.log`). The user's confirmation and `adb devices` do not prove that the log is recording, and `adb shell getprop` may be denied the snoop mode and return an empty value.

## 2. Run the actions in the official app

Before action 1, have the user confirm: the pad is powered and idle, no other client (web app, script, other phone) is connected to it, and the official app is closed.

Do one action at a time and wait about 10 s after each. Ask for the time as HH:MM:SS, what the pad did (movement, countdown, delay, beeps, lights) and what the app showed, including tap counts and displayed values. Record it with what was expected in the step table.

1. Open the app and connect.
2. Start.
3. Speed up, then speed down.
4. Incline up, then back to 0 (skip if the pad has none).
5. Pause.
6. Resume.
7. Stop.
8. Disconnect: close the app.
9. If there is a remote, as separate actions: (a) reconnect the app, (b) start, (c) pause, (d) stop, using only the remote for b to d. Leave any app prompt unanswered. Record how each key was pressed (single, double or long press, wake click).

An action may only be reachable through another (for example Stop only after Pause); record the path taken. Add actions the app offers beyond these. Do not use firmware update.

Check: every row has a time and an observation.

## 3. Pull and decode

1. `adb bugreport raw/bugreport.zip`, then extract the `btsnoop_hci.log` from it into `raw/`. Its path inside the zip varies by vendor (Samsung: `FS/data/log/bt/`); search the listing for `btsnoop`.
2. Record `shasum -a 256` of the log in the template.
3. Decode it with a btsnoop decoder: `python3 scripts/urevo/btsnoop_decode.py <run>/raw/btsnoop_hci.log > <run>/raw/decoded.txt`, and `gatt_map.py` the same way for the handle table. If the existing decoder does not fit this phone or device, add one under `scripts/<device>/`.
4. Keep only the lines for this device's connections.
5. Compare the first connect in the decoded log with the time of action 1. Record any offset in the run file; some phones log local time and the decoder adds the UTC offset again.

Check: every action in the step table has matching traffic. If one is missing, say so and repeat that action; do not fill it in from memory.

## 4. Fill the template and redact

1. Copy the decoded frames into `run.md` under their step. Copy from decoder output, do not retype.
2. Write conclusions with step numbers. Everything else goes under "Unconfirmed".
3. Redact Bluetooth addresses, serial numbers (read of `2a25`), system IDs (read of `2a23`, which can encode the address), account data, other devices and personal times. An address can also hide in another characteristic read (as text or bytes) or in advertisement manufacturer data. List each removal in the redaction log.
4. Search the run folder, excluding `raw/`, for addresses. Both of these must find nothing:
   - `rg -g '!raw' '([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}' <run folder>`
   - `rg -i -g '!raw' 'aa[ :]?bb[ :]?cc[ :]?dd[ :]?ee[ :]?ff|ff[ :]?ee[ :]?dd[ :]?cc[ :]?bb[ :]?aa' <run folder>`, with the device's address in place of `aa` to `ff`

Check: the user reviews `run.md`. Commit the run folder without `raw/`.

## 5. Clean up

Unless another capture is planned, turn the snoop log off and reboot the phone. Close the official app. Keep `raw/` (gitignored); do not delete it.
