# Cadence

**Realistic human typing for any browser text field.** Open-source Chrome extension by [PrivateByte](https://privatebyte.com).

Most "humanize typing" tools use uniform random delays — easy to detect because real humans don't type that way. Cadence uses a **statistical cadence model** that matches how humans actually type:

- **Log-normal inter-keystroke distribution** (heavy-tailed, not Gaussian — humans have occasional long pauses + bursts)
- **Bigram speedups** — common letter pairs (`th`, `he`, `in`, `er`) type faster, just like real fingers
- **Punctuation pauses** — calibrated milliseconds after commas, periods, newlines
- **Typo + correction simulation** — QWERTY-adjacent errors with realistic backspace + recovery timing
- **Per-user calibration** — run a 2-minute typing test, Cadence fits the model to *your* rhythm

## Use cases

- Live demos / screencasts where you want a typing effect (not paste)
- Form filling without looking like a bot
- Testing apps with realistic user input
- Avoiding paste-detection on platforms that flag copy-pasted content
- Multi-account workflows where each session looks like a different human

## How it works

1. Paste or type your text in the popup
2. Set speed + typo rate (or use your calibrated profile)
3. Click "Type into next field"
4. Click into any text field on the page — Cadence types it character-by-character

Everything runs locally in your browser. No data leaves your machine. No telemetry. The full source is in this repo.

## Install

- **Chrome Web Store**: [coming soon]
- **Edge Add-ons**: [coming soon]
- **From source**:
  ```bash
  git clone https://github.com/zvizr/cadence
  ```
  Then in Chrome: `chrome://extensions` → enable Developer Mode → "Load unpacked" → select the `extension/` directory.

## Calibration

The default cadence model is good. The calibrated model is better.

Click the Cadence icon → "Calibrate". You'll type a ~500-character passage at your natural pace. Cadence captures every keystroke timing and fits a statistical model of *your* typing rhythm. From then on, the engine simulates your fingerprint.

You can name multiple profiles (`laptop`, `external-kb`, `late-night`) and switch between them. The popup reminds you to recalibrate after 30 days — typing rhythm drifts.

## Privacy

- 100% local. No data collection, no telemetry, no analytics.
- Calibration data stored in `chrome.storage.local` (your browser only).
- Open-source: read the code in this repo.

## The engine

The cadence model is fully documented in `extension/typing-engine.js`. PRs welcome.

## License

MIT.

## Built by PrivateByte

[PrivateByte](https://privatebyte.com) is a hosting company building anti-detection infrastructure for serious operators: residential proxies, mobile proxies, dedicated VPS, web unlocker, Android cloud, and more. If you're using Cadence as part of a scraping or multi-account workflow, you probably need our other tools too.
