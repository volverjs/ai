# Volver AI skill

Use this skill for on-device language detection, translation, glossaries, transcription, document scanning, OCR, background removal and local search with `@volverjs/ai`. The [entry point](SKILL.md) routes each task to a small reference with API examples, lifecycle rules and checks.

## Installation

From the root of a checkout containing this directory:

```bash
npx skills add . --skill volverjs-ai
```

Or install the skill directly from the repository:

```bash
npx skills add volverjs/ai --skill volverjs-ai
```

The skill does not install the library, download model weights or grant access to data. Check the installed exports first. The search APIs target the 0.2 line and are not present in 0.1.1.

## Example prompts

- Translate English to Italian using the browser first. Never download a fallback model without asking.
- Detect the source language, confirm the translation direction and apply a product glossary.
- Record a short microphone clip on demand and export reviewed Whisper subtitles.
- Scan a page from the camera, correct Italian OCR and translate the approved text.
- Process a batch of local photos one at a time without increasing input opacity.
- Generate a portable index of our authorized product rows and update it from yesterday's snapshot.
- Use a `VvCombobox` for product lookup by SKU and natural language, with keyword search before consent.

For component behavior and styles, pair the [combobox recipe](references/ui-vue-integration.md) with the `volverjs-ui-vue` and `volverjs-style` skills. The adapter does not add a runtime UI dependency to the AI library.
