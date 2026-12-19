# Abyss — a living sea

Abyss is a first-person fish simulator. Design your own fish, pick a rule and a place, then swim. The sea is fully 3D, and it is built with Three.js and Vite. You can play it in the browser or install it on Windows.

## Play in the browser

Open **https://hudmebac.github.io/fish/** and click **Swim in**.

## Download for Windows

On the start screen click **Download for Windows**. You can also open this link directly:

**https://github.com/Hudmebac/fish/releases/latest/download/Abyss-Setup.exe**

1. The browser downloads `Abyss-Setup.exe`.
2. Open `Abyss-Setup.exe`.
3. Click **Next**, choose the folder you want, then click **Install**.
4. The game starts when the install ends. The **Abyss** shortcut is on your desktop and in the Start menu.

The installed game needs no browser and no internet. It runs in its own window, uses your graphics card, and saves your fish, settings and records on your PC. Press **F11** for full screen. Windows 10 or 11 on a 64-bit PC is needed.

### If Windows shows a warning

A new installer has no download history yet, so Windows may show one of these:

- **Microsoft Defender SmartScreen:** "Windows protected your PC". Click **More info**, then **Run anyway**.
- **Edge:** "Abyss-Setup.exe isn't commonly downloaded. Make sure you trust Abyss-Setup.exe before you open it." Open the Downloads panel, click **...** next to the file, then **Keep**.
- **Chrome:** "Keep" in the Downloads bar.

The warning comes from the file's download reputation, not from the game. It goes away over time when the installer is signed with a code-signing certificate and more people download it (see [Code signing](#code-signing-for-maintainers)).

## Features

- **Fish designer:** pick a kind (reef fish, shark, pike and more), then set the size, tail, back colour and fin colour. A button gives you a random fish.
- **Four modes:**
  - **Explorer** — free swim. Nothing hunts you, and you never get hungry.
  - **Growth** — start as a 5 cm fry and evolve step by step up to 34 m. Eat and swim to grow. Hunters grow with you, and small hunters become food.
  - **Survival** — food drains away. Eat to stay alive and to grow. Hunters grow too.
  - **Predator** — you are the hunter. Every small fish is food. Each cleared round brings new fish, new movement and bigger hunters.
- **Six places:** Lagoon, Deep sea, Lake, River, Pond and Fish tank. Each place has its own water, light, food, fish and props.
- **HUD:** health, food and rest bars, a depth gauge, and a radar. On the radar, green is food, red is a hunter and blue is a cave.
- **Gold chests:** swim low to lift the sand and look for gold dust. Send a light pulse to make the glints shine, and the chest marks itself on the radar for a moment.
- **Sound:** sea music and all sound effects are made in the game. The project uses no audio files.
- **Settings:** music and water sound volume, sound on or off, and high or light graphics. The game saves your settings.
- **Records:** your best times and scores are saved.

## Controls

| Input | Action |
| --- | --- |
| Mouse | Steer the fish |
| W | Glide |
| Shift | Burst |
| Space | Swim up |
| C | Swim down |
| R | Rest |
| F | Send a light pulse |
| V | Deep sight |
| M | Turn the sound on or off |
| F11 | Full screen in the Windows app |

On a touch screen, drag the water to steer, tap **Swim** to go on its own, and use the Pulse, Sound and Menu buttons.

## Code signing (for maintainers)

`Abyss-Setup.exe` and `Abyss.exe` are signed automatically when a code-signing certificate is present. No certificate is included in the repo, and no certificate is bought for you.

The build uses electron-builder. It finds the certificate from two environment variables:

| Variable | Value |
| --- | --- |
| `WIN_CSC_LINK` | The `.pfx` / `.p12` file: a file path, an `https://` URL, or the base64 text of the file |
| `WIN_CSC_KEY_PASSWORD` | The password of the `.pfx` file |

When both are set, electron-builder signs the app `.exe` and `Abyss-Setup.exe` with `signtool.exe` (SHA-256, with a timestamp). When they are not set, the build is unsigned and still works.

### Steps once you have a certificate

1. Get a standard (OV) code-signing certificate from a certificate authority. Ask for the certificate and its private key as a `.pfx` / `.p12` file.
2. Make the base64 text of the file:
   - Git Bash or Linux: `base64 -w 0 cert.pfx > cert.b64`
   - PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\cert.pfx")) | Set-Content cert.b64`
3. On GitHub open the repository, then **Settings → Secrets and variables → Actions → New repository secret**. Add two secrets:
   - `WIN_CSC_LINK`: the text inside `cert.b64`
   - `WIN_CSC_KEY_PASSWORD`: the password of the `.pfx` file
4. Delete `cert.b64` from your computer. Never commit the `.pfx` file or the password.
5. Publish a release. Update `version` in `package.json` if you want, commit, then push a version tag:

   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```

   The **Build Windows installer** workflow starts. It builds the app, signs `Abyss.exe` and `Abyss-Setup.exe`, checks the signature with `Get-AuthenticodeSignature`, and attaches `Abyss-Setup.exe` to the GitHub release. The download link on the site always gives the installer of the latest release.

To check the result on Windows:

```powershell
Get-AuthenticodeSignature .\Abyss-Setup.exe | Format-List Status, SignerCertificate
```

`Status` must be `Valid`, and `SignerCertificate` shows your name.

### Build a signed installer on your own PC

In PowerShell set the same two variables for one session, then build:

```powershell
$env:WIN_CSC_LINK = "C:\path\cert.pfx"
$env:WIN_CSC_KEY_PASSWORD = "your-password"
npm run dist:win
```

The signed installer is written to `release\Abyss-Setup.exe`.

### Other certificate types

- **EV certificate on a hardware token:** the private key cannot be exported to a `.pfx` file. Build on a Windows machine that has the token and its driver. Add `"signtoolOptions": { "certificateSubjectName": "Your Company Name" }` inside `"win"` in `package.json` and use a self-hosted runner with the token attached.
- **Azure Trusted Signing (cloud signing):** add `"azureSignOptions"` inside `"win"` in `package.json` with your account name, profile name, endpoint and publisher name, and add the `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` secrets to the workflow.

See the electron-builder code-signing guide for these options: https://www.electron.build/docs/features/code-signing/code-signing-win

### About SmartScreen

Signing removes the "Unknown publisher" name and lets Windows verify the file. SmartScreen also uses download reputation, so a new certificate or a new file can still show a warning at first. The warning fades as the signed installer is downloaded more often. A certificate authority cannot buy instant SmartScreen trust for you. If you need no warning at all from day one, publish the game through the Microsoft Store (MSIX).

## Run the project

You need Node.js 18 or newer.

```bash
npm install
npm run dev
```

Open the address that the command prints (usually `http://127.0.0.1:5173/`).

To make a production build:

```bash
npm run build
npm run preview
```

The build is written to `dist/`.

### Desktop app and installer

```bash
npm run desktop    # build the game and open it in the desktop window
npm run dist:win   # build the game and make release\Abyss-Setup.exe
```

`npm run desktop` uses the installed Electron. `npm run dist:win` builds the Windows installer with electron-builder. The installer lets the user pick the folder, installs for the current user without an admin prompt, and adds desktop and Start menu shortcuts.

The desktop app loads `dist/` from its own `abyss://game/` address inside an Electron window (`electron/main.cjs`). The site hides the **Download for Windows** link when the page runs inside the desktop app.

## Project layout

```
index.html          page markup and HUD
src/main.js         app start
src/style.css       all styles
src/fish/           fish model builder
src/gfx/            shared materials
src/sim/
  sim.js            main game loop, modes, HUD, scoring
  habitats.js       modes, places and fish species
  life.js           schools, hunters, food and respawns
  player.js         player movement and camera
  world.js          place props, water, light and surface
  treasure.js       buried chests
  music.js          game-made music
  sfx.js            game-made sound effects
electron/
  main.cjs          desktop window and local game server
  preload.cjs       tells the page it runs in the desktop app
build/icon.png      app and installer icon
.github/workflows/
  pages.yml         deploy the site to GitHub Pages
  release.yml       build, sign and release the Windows installer
```
