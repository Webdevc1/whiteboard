# Whiteboard

An endless whiteboard on your laptop and your phone. Draw on one and it appears on the other while you draw. Apart from each other both keep working, and when they meet again the boards merge by themselves.

**Laptop:** double-click `run.bat`. It uses the Electron that Alcom already downloaded. `Put on desktop.bat` makes an icon.

**Phone (Android 10 or newer), once:** put it on the same Wi-Fi, press **Connect a phone** on the laptop, scan the code with the phone's camera, download the app from the page that opens, install it, go back to the page and press **Connect this phone**.

## What it can do

- **Pen, highlighter, eraser.** Pressure from the stylus. Your hand on the screen does nothing. The button on the pen rubs out. The eraser takes whole strokes, or only what you touch.
- **Clean shapes.** Hold still at the end of a stroke: a rough box, circle, diamond, triangle, line or arrow becomes a clean one. A line between two shapes sticks to both. The switch next to the pen sizes does it without holding.
- **Diagrams.** Ten shapes (database, queue, cloud, person...). Arrows follow the shapes when you move them. Drag from a dot next to a shape to connect it.
- **Notes, text, code, formulas, pictures.** Code gets its colours, formulas are LaTeX. Paste or drop pictures.
- **Frames.** Draw a frame around each step of a talk, then present them one by one, or save them as a PDF.
- **Timelapse.** Plays the board from the first stroke, with the thinking time cut out. Save it as a video, wide or tall for Shorts.
- **OBS.** The menu has an address for a Browser source. It shows the board without buttons, or see-through over your game or code. The laser pointer shows too.
- **Follow.** Press the button with the other device's name to always see what is open there.

With fingers: two move and zoom, a tap with two is undo, with three redo. On the laptop press `?` for all keys.

## If something doesn't work

- **The page behind the code doesn't open:** same Wi-Fi on both? If Windows asked about the network and you pressed Cancel, open "Allow an app through Windows Firewall" and tick Electron. Some hostels and colleges don't let devices see each other: use the phone's hotspot for the laptop.
- **"App not installed":** an older copy signed with another key is there. Remove it first. Boards that only the phone had are gone then, so connect once before.
- **The phone doesn't connect any more:** both apps must be open. The laptop can also wait next to the clock (in **Connect a phone**).

## Files

| File | Job |
|---|---|
| `ui/model.js` | What a board is, how two versions merge, undo |
| `ui/geom.js` | Shapes, connectors, the eraser, rough to clean |
| `ui/engine.js` | Pens, tools, selection, camera |
| `ui/draw.js` | Draws everything, for the screen, the video, the PDF and OBS |
| `ui/replay.js`, `ui/export.js` | Timelapse, pictures, PDF |
| `ui/store.js`, `ui/app.js` | Saving and connecting, and all the buttons |
| `hub.js`, `wire.js` | The laptop's side: files, the phone, the OBS page |
| `main.js` | The window |
| `android/` | The phone app. `build.sh` makes `Whiteboard.apk` |

Your boards are in `%APPDATA%\whiteboard\boards`, one file each. Copy that folder for a backup.

`android/whiteboard.keystore` signs the phone app. Keep it, and don't put it on GitHub (`.gitignore` already leaves it out): without it a new version can't be installed over the old one.

## How it works

A board is not saved as a picture but as a list of small changes. Each device numbers its own changes. When the two meet, each says how far it knows the other's list, and gets only the rest. For every single field (the place of a note, its text...) the newest change wins, so moving a note on the phone and rewriting it on the laptop keeps both. The same list, played by time, is the timelapse.

The line between them is encrypted with the key in the QR code. Nothing goes over the internet.

## Tests

- `node --test`: merging, shapes, saving, encryption, and the phone's own connection code (that one needs Java)
- `node check/e2e.cjs <electron> <folder>` and `node check/touch.cjs`: the real app next to a pretend phone, pen and fingers. These need Playwright.

Libraries, all inside: perfect-freehand, MathJax, highlight.js, qrcode-generator, the fonts Atkinson Hyperlegible and JetBrains Mono.

## Explain it back

- [ ] Both devices change the same note while apart. Why doesn't it matter whose changes arrive first?
- [ ] Why does each device number its changes, when there is already a clock?
- [ ] Why does undo on the phone not take back what you drew on the laptop?
- [ ] The key is in the address behind the QR code. Why does nobody on the Wi-Fi see it?
