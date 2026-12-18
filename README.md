# Abyss — a living sea

Abyss is a first-person fish simulator that runs in the browser. Design your own fish, pick a rule and a place, then swim. The sea is fully 3D, and it is built with Three.js and Vite.

## Features

- **Fish designer:** pick a kind (reef fish, shark, pike and more), then set the size, tail, back colour and fin colour. A button gives you a random fish.
- **Four modes:**
  - **Explorer** — free swim. Nothing hunts you, and you never get hungry.
  - **Growth** — start as a 5 cm fry and evolve step by step up to 34 m. Eat and swim to grow. Hunters grow with you, and small hunters become food.
  - **Survival** — food drains away. Eat to stay alive and to grow. Hunters grow too.
  - **Predator** — you are the hunter. Every small fish is food.
- **Six places:** Lagoon, Deep sea, Lake, River, Pond and Fish tank. Each place has its own water, light, food, fish and props.
- **HUD:** health, food and rest bars, a depth gauge, and a radar. On the radar, green is food, red is a hunter and blue is a cave.
- **Gold chests:** swim low to lift the sand and look for gold dust. Send a light pulse to make the glints shine, and the chest marks itself on the radar for a moment.
- **Sound:** sea music and all sound effects are made in the browser. The project uses no audio files.
- **Settings:** music and water sound volume, sound on or off, and high or light graphics. The game saves your settings in the browser.
- **Records:** your best times and scores are saved in the browser.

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

On a touch screen, use the on-screen Pulse, Sound and Menu buttons.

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
  music.js          browser-made music
  sfx.js            browser-made sound effects
```
