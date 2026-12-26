# The Windows app

A window of its own around the interface, with the server inside it. People install it with one line in PowerShell:

```powershell
irm https://raw.githubusercontent.com/luanvenancio/design-extractor/master/desktop/install.ps1 | iex
```

It fetches the window (1 MB) and opens it. The window then fetches the engine, what the server runs on (56 MB), while it can be used: a link added meanwhile is captured once the engine is there. The same line updates it, and fetches the engine again only when that changed. It needs 64-bit Windows 10 (1809) or later and no administrator rights.

| | |
|---|---|
| `Shell.cs` | The window (WebView2): starts the server, shows the last view until the live one is ready |
| `Setup.cs` | Fetches and unpacks the engine: four connections, carries on after a cut, checked by checksum |
| `window.js`, `window.css` | What the window adds to the page: title bar, glass, its last list and camera |
| `build.mjs`, `pack.ps1` | Build everything a release holds into `dist/release` |
| `install.ps1`, `uninstall.ps1` | Installing, updating and removing |
| `version.json` | The version |

## Build and try it

```powershell
node desktop/build.mjs
$env:DESIGN_EXTRACTOR_FROM = "desktop\dist\release"
Get-Content desktop\install.ps1 -Raw | iex
```

`DESIGN_EXTRACTOR_FROM` may also be an address that serves that folder.

Everything of the person's is in `%LOCALAPPDATA%\DesignExtractor`: `library`, `engine`, `profile` (the web view's own files) and `state` (window position, `server.log`). Set `DESIGN_EXTRACTOR_HOME` to use another folder. The server listens on the first free port from 47390 and answers only this machine.

## Release

Set the version in `version.json`, then push a tag such as `v0.1.0`. The `release` workflow builds it, installs it once, and makes a **draft** release; the install line serves it once the draft is published.

To try the installer beside an installed app, also set `DESIGN_EXTRACTOR_HOME` to an empty folder and `DESIGN_EXTRACTOR_QUIET` to `1`: no shortcut, no entry in Settings, not started.
