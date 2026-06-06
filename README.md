# Peanut Butter and Image (PBI2)

Peanut Butter and Image, or PBI2, is a small local LM Studio based prompt enhancer. It turns markdown prompt style guides, text prompts, and optional image references into final text prompts through the model already loaded in LM Studio.

The app keeps your personal markdown guide library local in `guide-library/`. That folder is intentionally ignored by Git so private guides are not uploaded.

## Run

```powershell
npm start
```

Open http://localhost:5177.

## LM Studio

Start LM Studio, load a model, and enable the local server. The app expects the OpenAI-compatible API at:

```text
http://127.0.0.1:1234/v1
```

To use another endpoint:

```powershell
$env:LMSTUDIO_URL="http://127.0.0.1:1234"; npm start
```

## Use

- Drop `.md` files, markdown folders, or images into the guide panel.
- Markdown files are copied into the app's `guide-library` folder and loaded automatically the next time the app starts.
- Active markdown guides glow and draw animated lines to the center prompt area.
- Enter a main prompt, choose whether to include negative prompts, set prompt count, and optionally set a word limit.
- Set Image mode to `Describe for T2I` when an image should become a fresh text-to-image prompt. Use `Edit / I2I` only when you want transformation instructions for the existing image.
- Images are sent as visual references when the loaded LM Studio model supports vision input.

## Example Guide

The repo includes one generic SFW example guide:

```text
examples/generic-sfw-style-guide.md
```
