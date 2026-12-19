# Zone2Pad

**Open the app:** https://lukstei.github.io/zone2pad/

<!-- guide:start -->
## What it does

Zone2Pad keeps your heart rate in zone 2 while you walk. You wear a heart-rate sensor, the app
reads it over Bluetooth and changes the belt speed of your walking pad every 10 seconds, in small, smooth steps.
It saves every workout, so over the weeks you can see whether you walk faster at the same heart rate.

![Live view during a workout](public/screenshots/live.png)

## What you need

- **Google Chrome on a desktop or laptop computer.** The app talks to your devices through Web Bluetooth.
  Safari and Firefox don't support it. Other Chromium browsers (Edge, Chrome on Android) might work, but
  nobody has tested them.
- **A UREVO walking pad, model URTM051.** It's the only pad the app supports and has been tested with: other pads are not listed
  or are refused after you pick them. Support for more pads can be added, see below.
- **A Bluetooth heart-rate sensor.** Any device that broadcasts the standard Bluetooth heart-rate signal works:
  a chest strap, an arm band, or a smartwatch with heart-rate broadcast turned on (on Garmin watches it's called
  "Broadcast Heart Rate"; Polar, Coros and Suunto have similar settings). An Apple Watch doesn't broadcast by default.
- **Close the pad's phone app** before you connect. A pad accepts only one Bluetooth connection at a time.

## Privacy

Zone2Pad runs in your browser and requires no account. It connects to your walking pad and heart-rate sensor
over Bluetooth, and stores your settings and workout history on your device. The hosted site uses Cloudflare
Web Analytics, which can collect page visits and load timings. Zone2Pad does not upload your heart-rate readings
or workout history.

If you clear your browser's site data, you delete your workouts too. Use **Export** on the History page to keep
a copy, or let the app save to a file automatically (see History below).

## Safety

This is a hobby project, not a medical device. Check with a doctor before you start a new training plan.
The red **Emergency stop** button in the top right stops the belt at any time, with or without a workout.
If your heart-rate signal drops out, the app keeps the current speed until the signal comes back.
Stay on the pad and pay attention, the same as with any treadmill.

## Your first workout

### 1. Set your heart-rate zones

Click **Training settings** at the bottom of the Live page and enter three numbers:

- **Zone 1 / 2:** the heart rate where zone 2 starts.
- **Zone 2 / 3:** the heart rate where zone 2 ends. The app aims for the middle of the two.
- **Resting heart rate:** a fixed reference value for the fitness index. Pick one number (for example 60)
  and keep it; don't update it daily from your watch.

Not sure about your zones? Zone 2 is an easy pace: you can speak in full sentences the whole time.
Your watch's training zones or a lab test give you a starting point. A range about 10 bpm wide works well.
If the workouts feel too easy after a few weeks, move both thresholds up by 5 bpm.

### 2. Connect the pad and the sensor

At the bottom of the Live page:

1. Click **Connect pad**. Chrome opens a list of nearby devices; pick your pad.
2. Click **Connect HRM** and pick your heart-rate sensor.

### 3. Set up the workout

Click **Edit** next to **Setup** and choose:

- **Duration:** total length, including the warm-up.
- **Start speed:** the speed for the warm-up and the start of the workout.
- **Incline:** stays the same for the whole workout. Use the same incline every time if you want to compare workouts.
- **Warm-up:** the app holds the start speed this long. The warm-up ends early if your heart rate reaches the top of zone 2.

### 4. Start and walk

Click **Start**. During the warm-up the speed stays fixed. After that, the app checks your heart rate every
10 seconds and speeds up or slows down by at most 0.2 km/h at a time. It reacts to where your heart rate is
heading, so it won't chase every beat.

On screen:

- **The big number** is your current heart rate. Next to it you see your zone and the target range.
- **The chart** shows heart rate and speed over time.
- **The strip at the bottom** has one segment per minute. Yellow means you were in zone 2, blue means
  warm-up or below the zone, orange means above.

Use **Pause** and **Stop** in the Setup row. When you stop, the app saves the workout before it stops the belt.

If something goes wrong, a warning appears above the chart:

- **Walking pad disconnected:** the app can't control the belt. Reconnect, or stop the belt with the remote.
- **Heart-rate monitor disconnected** or **Signal lost:** the speed stays the same until you reconnect.
- **Sudden HR drop ignored:** optical sensors sometimes report a sudden drop. The app holds the speed until your heart rate
  reads normal again. If it keeps happening, tighten your watch or strap.

If you reload the page during a workout, your workout continues. You only have to connect the pad and the sensor again.

## History

![History with progress chart](public/screenshots/history.png)

The History page lists your finished workouts and charts your progress.

- **Net index:** your average speed from zone-2 entry onward, divided by how far your heart rate rose above your
  resting heart rate. If it goes up, you walk faster at the same effort. The line shows the average of your
  last 5 valid workouts; single days vary a lot.
- **Drift:** how much slower you walked in the second half of the measured workout than in the first. Above
  5 % the app marks it: your zone was too high that day, or the room was too warm. Less drift over the weeks is
  progress too.
- **Avg HR (from entry)** uses the same zone-2-entry window as net index and drift. **Time in zone 2** counts
  the post-warm-up period.
- Workouts are left out of the chart and rolling line when they measure less than 70 % of the longest measured
  progress window in their series, contain too many removed HR glitches, or have too many missing samples. They
  stay in the table with the reason and show `—` for net index and drift.
- Workouts with a different incline or different zone settings appear as separate series, because you can't compare them.

For comparable numbers, train at about the same time of day and at a similar room temperature.

**Back up your data:** **Export** downloads all workouts as a JSON file, and **Import** restores one (it replaces
your current history). In Chrome you can also click **Auto-save to file…**, and the app saves every workout to that file.
After a browser restart, click **Reconnect** to give Chrome permission again.

## Try it without hardware

On the **Debug** page, switch **Pad** and **HRM** to **Mock** to simulate a walking pad and a heart-rate sensor.
Use them to explore the app before you buy or connect anything.

## Troubleshooting

- **My pad or sensor doesn't show up in Chrome's list.** Check that Bluetooth is on, close the pad's phone app,
  and wake the sensor up (put the chest strap on, or start heart-rate broadcast on your watch).
- **The Connect button does nothing.** You need Chrome on a computer, and the page must come from `https://`.
- **The pad ignores incline.** Some pads have no incline motor. The app detects this and asks you to set the incline to 0 %.
<!-- guide:end -->

## Support another pad

Other walking pads can be added. Record what the pad's official Android app sends over Bluetooth with the
[evidence playbook](docs/evidence/PLAYBOOK.md), and open a pull request with the redacted run notes. An AI coding agent can
guide you through the capture and write the driver; [docs/ADDING_A_PAD.md](docs/ADDING_A_PAD.md) explains how. A pull request
with evidence alone is welcome too.

## Technical notes

- How the app decides the speed, and why the progress metrics work the way they do:
  [CALIBRATION.md](CALIBRATION.md) (German).
- The measured UREVO Bluetooth protocol and every quirk found so far: [PAD_BLE.md](docs/evidence/urevo/PAD_BLE.md).

## Development

Requires Node 24 and pnpm (version pinned in `package.json`).

```bash
pnpm install
pnpm dev       # http://localhost:3000
pnpm verify    # lint, typecheck, build, tests
```

Built with TanStack Start in SPA mode (static files only), React, Tailwind and Biome.

## Releasing

```bash
pnpm release
```

Run it yourself in a terminal from an up-to-date `main`. It runs `verify`, has Claude write the
[CHANGELOG.md](CHANGELOG.md) entry from the diff since the last release, and asks you to confirm.
Then it commits, tags the release with the date (`v2026.11.30`, or `v2026.11.30.2` for a second release that day)
and pushes. The tag triggers the release workflow, which deploys to GitHub Pages and creates the GitHub Release.
The site only changes when you release.

One-time GitHub setup:

1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Environments → `github-pages` → Deployment branches and tags: add a tag rule `v*`
   (by default only the default branch may deploy to Pages).

## License

[MIT](LICENSE)
