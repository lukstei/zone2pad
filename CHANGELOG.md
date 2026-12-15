# Changelog

## v2026.12.15

### Added

- Initial release of Zone2Pad, a browser app that drives a walking pad over Web Bluetooth to keep your heart rate in zone 2.
- Closed-loop pacing: belt speed is adjusted automatically from smoothed heart rate and its trend, with a dead band around the zone centre, gentle speed steps and a speed cap.
- Smooth speed and incline changes, so the belt never jolts your stride.
- Warm-up phase at a fixed start speed that ends on a timer, or early once your heart rate reaches the zone 2 range.
- Protection against optical heart-rate sensor glitches: brief sudden drops are ignored and speed is held instead of being raised.
- Support for the UREVO URTM051 walking pad and any standard Bluetooth heart-rate monitor, with automatic detection of incline support.
- Live view with heart rate, zone, speed, incline, time and distance, a heart-rate and speed chart, pause/resume/stop controls and an emergency stop.
- Warnings for lost heart-rate signal, device disconnects and unsupported browsers. Speed is held steady when the heart-rate signal is lost.
- Automatic reconnection to the last used pad and heart-rate monitor after a page reload, and resuming of a running workout.
- Configurable zone thresholds, resting heart rate, workout duration, start speed, incline and warm-up length.
- History view with a workout table, session details and a fitness progress chart per incline.
- Local-only storage in the browser, with optional automatic backup to a JSON file you choose, plus manual JSON export and import.
- Simulated walking pad and heart-rate monitor for trying the app without hardware.
- Debug view showing raw device and controller state.

