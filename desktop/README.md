# The Windows app

A window of its own around the interface, with the server inside it. People install it with one line in PowerShell:

```powershell
irm https://raw.githubusercontent.com/luanvenancio/design-extractor/master/desktop/install.ps1 | iex
```

The same line updates it. It needs 64-bit Windows 10 (1809) or later and no administrator rights.

| | |
|---|---|
| `Shell.cs` | The window (WebView2): starts the server, shows the last view until the live one is ready |
| `window.js`, `window.css` | What the window adds to the page: title bar, glass, its last list and camera |
| `build.mjs` | Builds `dist/app`; with `--zip`, also the download and its checksum |
| `install.ps1`, `uninstall.ps1` | Installing, updating and removing |
| `version.json` | The version |

## Build and try it

```
node desktop/build.mjs
desktop\dist\app\DesignExtractor.exe
```

Everything of the person's is in `%LOCALAPPDATA%\DesignExtractor`: `library`, `profile` (the web view's own files) and `state` (window position, `server.log`). Set `DESIGN_EXTRACTOR_HOME` to use another folder. The server listens on the first free port from 47390 and answers only this machine.

## Release

Set the version in `version.json`, then push a tag such as `v0.1.0`. The `release` workflow builds the zip and makes a **draft** release; the install line serves it once the draft is published.

To test the installer without a release, set `DESIGN_EXTRACTOR_FROM` to `desktop\dist`, `DESIGN_EXTRACTOR_HOME` to an empty folder and `DESIGN_EXTRACTOR_QUIET` to `1`, then run `desktop\install.ps1`.
