# AccountWarm

A local workspace for managing social accounts and turning long videos into short MP4 clips. Import a video, find a moment in the transcript, trim the cut, and prepare a post without leaving the browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dashboard-dark.png">
  <img alt="AccountWarm dashboard with sample accounts and clips" src="docs/dashboard.png">
</picture>

## Run on Windows

Install Node.js with npm, then run the following in PowerShell.

```powershell
git clone https://github.com/PixelAlien0/AccountWarmer.git
Set-Location AccountWarmer
npm.cmd ci
npm.cmd run install-browser
npm.cmd start
```

Open [127.0.0.1:3847](http://127.0.0.1:3847). The account manager uses local Playwright browser profiles. Keep this app on a trusted machine. The local server has no sign-in screen, and account credentials are stored in plain text in `data/store.json`. Keep your data, video folders and browser profiles private.

For video work, follow the [media setup and clipping guide](CLIPPING.md#local-tools) to install FFmpeg, ffprobe, yt-dlp and faster-whisper. Restart the server after installing tools. The first speech transcription downloads a model.

## From source to post

1. Open **Source Library** to import a video you have permission to use from YouTube or drag in a local file.
2. Use **AI Clipper** to find speech or audio highlights. Use **Video Editor** for manual cuts, framing and playback. Select **None** for a clean export without burned captions.
3. Open **Clips Queue** to assign an account, edit post text and save a cover. Set an optional local time for the calendar. Publish manually and mark the clip posted.
4. Check **Dashboard** for today's schedule, recent activity and queued clips. **Analytics** counts clips by portfolio. **Revenue** totals amounts you enter in USD.

The **Management** section groups accounts, portfolios, proxies and the warmer. Use **Settings** to change the theme, density, greeting and workspace restoration.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl + K | Find a page, account, portfolio, source or clip |
| Space / Left / Right | Play or pause / move one second |
| I / O | Set the start or end of a cut |
| Ctrl + Z / Ctrl + Shift + Z | Undo or redo cut, segment, framing and caption style edits for the current source |

Right-click an account, source or clip for actions. Drag the editor divider to resize the panels, or focus it and use the arrow keys.

## Tests

`npm.cmd test` runs the unit suite and design checks. With the media tools installed, `npm.cmd run test:e2e` exercises the workflow in Chromium using a generated video and a separate store. It requires Windows speech synthesis and port 3899.
