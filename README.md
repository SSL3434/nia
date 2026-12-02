# Nia Studio

A browser-based video editor with a dark, Premiere-style layout. It can edit your clips automatically, or you can edit by hand. Everything runs locally in the browser, and your media never leaves your machine.

## Features

**Automatic editing**
- **Auto Edit to Music**: pick a song and some footage, and it builds a montage that cuts on the beat. Transitions land on the downbeats and the song goes on A1. Cut pacing can be *Auto*, which cuts faster in loud parts, or a fixed 1, 2, 4 or 8 beats. Shot order can be in order, shuffled, or "most action" (picked by motion). **Remix** tries another arrangement.
- **Auto Clips**: turns a long video (podcast, vlog, stream, talk) into short clips. It finds the most engaging moments using loudness, reactions, motion, pacing and strong opening lines from the transcript, and cuts them in pauses between sentences. Each clip is reframed to 9:16 so the crop follows the action shot by shot, with optional captions and pause removal. Every suggestion gets a score and the reasons for it. You can open a clip on the timeline to fine-tune it, or **Export all** in one go.
- **Optional music**: **Create music** composes an original instrumental track on your device (Chill lo-fi, Upbeat pop, Hip-hop or Cinematic, 30 s–3 min). It's free to use anywhere and comes with its exact beat grid, so it works with Auto Edit and Beat Sync. Auto Clips can put generated music or your own song under each clip. Any music clip can have fade in/out and **duck under voices**, so it dips automatically while people talk, both in playback and in exports.
- **Remove Silence (jump cuts)**: removes pauses from talking clips and closes the gaps.
- **Scene Edit Detection**: finds the shot changes in a clip and cuts them apart, accurate to the frame.

**Beat detection**
- Finds tempo, beats and downbeats using spectral flux and a dynamic-programming beat tracker. It runs in a Web Worker.
- **Mark beats** on the timeline as beat, downbeat or strong-hit markers. You can shift them with a sync offset, and fix a tempo that came out twice too fast or slow with ½× / 2×.
- Cut clips on every N beats or bars, snap existing cuts to the nearest beat, or add transitions on every cut that lands on a beat.
- **Beat FX**: zoom pulse, flash and shake that follow the beat markers.

**Auto subtitles**
- Speech-to-text runs in the browser with Whisper (transformers.js, using WebGPU when available, otherwise WASM). You can turn on word-level timing and choose from 15+ languages.
- Five caption styles: Bold Pop, Karaoke, Boxed, Classic and Minimal. All of them can highlight the active word and are burned into the export.
- Edit the transcript by hand. Import and export `.srt` / `.vtt`.

**Manual editing**
- Panels: Project bin, Effects, Markers, Effect Controls, Program monitor, Timeline with V1–V3, A1–A3 and a C1 caption track, tool strip and audio meters.
- Tools: Selection (V), Ripple (B), Razor (C) and Hand (H). You can drag clips across tracks, trim them, marquee-select, snap (S) to edits, markers and beats, and undo/redo.
- Transitions: Cross Dissolve, Dip to Black/White, Zoom Punch, Whip Pan, Spin, Glitch, Push Left/Up.
- Effect Controls: position, scale, rotation, opacity, exposure, contrast, saturation, blur, speed, volume. Values can be dragged left or right to change them, like Premiere.
- Sequence presets: 16:9, 9:16 (Reels/TikTok), 1:1, 4:5, 4K.
- Export to MP4 (H.264) or WebM, with captions and beat FX burned in.
- The project and media autosave to IndexedDB, so a reload brings everything back.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests: beat tracking, auto-edit, captions
npm run build      # production build in dist/
```

Use a recent Chrome or Edge for the best codec and WebGPU support.

## Hosting

Every push to `main` or `claude/video-editor-beat-detection-hxyjzh` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`:

**https://ssl3434.github.io/nia/**

The site is public, but your work isn't. Projects and media stay on your device (in the browser's storage) and are never uploaded.

## Android app (APK)

`.github/workflows/android.yml` packages the editor as an Android app with Capacitor on every push and publishes it here:

**https://github.com/SSL3434/nia/releases/download/android-latest/NiaStudio.apk**

The whole editor runs inside the app, with no website needed. Exports are saved to **Documents/Nia Studio**, and the app opens the share menu so you can send them on.

**Signing.** Android only installs an update over an existing app if both are signed with the same key. No key is committed to this repo. If the repo has the secrets `NIA_KEYSTORE_BASE64` (the .jks file in base64), `NIA_KEYSTORE_PASSWORD`, `NIA_KEY_ALIAS` and `NIA_KEY_PASSWORD`, every build is signed with that key and updates install in place. Without them, each build gets a one-off key, so you have to uninstall the old app before installing a new build, which also deletes the projects saved in it.

To build locally (needs Node 24, JDK 21 and the Android SDK), run `npm run build && npx cap sync android && cd android && ./gradlew assembleRelease`. Set the `NIA_KEYSTORE_*` / `NIA_KEY_*` environment variables to sign the build. Without them you get an unsigned APK.

## On your phone

On a phone, the app switches to a touch layout automatically: video on top, the timeline below, and the panels (Media, Edit, Auto Edit, Beats, Captions) in a bottom tab bar.

- Tap **+** on a media item to add it to the timeline.
- Tap a clip to select it, then drag it or its edge handles. Swiping elsewhere scrolls the timeline.
- Pinch to zoom the timeline. Use the scissors to split at the playhead, or the razor to tap-cut a clip.
- When an export finishes, tap **Save / Share → Save Video** to put it in Photos.
- To try the phone layout on a computer, add `?phone=1` to the URL.

Open **https://ssl3434.github.io/nia/** on your phone and tap **⤓ Install**. Step-by-step instructions for Android, iPhone and computers, which you can send to anyone, are in **[HOW-TO-OPEN.md](HOW-TO-OPEN.md)**.

## Quick start

1. Click **Import** and add a song and a few clips or photos.
2. Open the **Auto Edit** workspace and click **Auto Edit**. A beat-synced edit appears on the timeline.
3. Change anything by hand: trim, razor, swap transitions, adjust Effect Controls.
4. In **Captions**, click **Generate Captions** and choose a style.
5. Click **Export**.

Press `?` in the app to see all keyboard shortcuts.

## Notes

- Export runs in real time (MediaRecorder), so keep the tab visible until it finishes.
- The first time you generate captions, the app downloads the Whisper model from huggingface.co (about 40–250 MB depending on size). After that the browser caches it.
