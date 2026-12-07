# LowRange: a 4x4 rock-crawling sim

A browser game about crawling a 4x4 up rated rock trails: pick a rig, drop it into 4-Low, lock the diffs, air
down and pick your line. Simple low-poly pixel graphics on top of serious physics.

<h3 align="center"><a href="https://lowrange.vercel.app">Play it in your browser: https://lowrange.vercel.app</a></h3>

<p align="center">Free, no account, nothing to install. Multiplayer works by invite link: create a room, send the link.<br>
Needs a desktop browser with a keyboard or a gamepad.</p>

<p align="center"><a href="https://lowrange.vercel.app"><img src="docs/readme/lineup.webp" alt="The three rigs, the Rally Sedan, the Cruiser 76 and the Trail Pickup, parked side by side at Eagle Point above a desert basin" width="100%"></a></p>

<table>
  <tr>
    <td width="50%"><img src="docs/readme/articulation.webp" alt="The Cruiser twisted up on a rock spine, one front wheel drooped, on a double-black stage of The Gauntlet"><br><sub>Solid axles flexing on The Spine, a double-black stage of The Gauntlet</sub></td>
    <td width="50%"><img src="docs/readme/hud.webp" alt="The Pickup crawling over basalt boulders by the sea, with the driving HUD: gauges, shifter, tyre pressure, minimap and trail name"><br><sub>Basalt Garden on Coralume Island, aired down to 10 psi, a wheel in the air</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/winch.webp" alt="The Pickup winching itself up a steep granite slab, the line strapped round a rock above"><br><sub>Winching up the granite tiers of Widowmaker Falls</sub></td>
    <td width="50%"><img src="docs/readme/mud.webp" alt="The Cruiser caked in mud up to its doors, deep ruts behind it in a bog"><br><sub>Bog Run: the mud ruts, sinks and sticks to the truck</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/desert.webp" alt="The Cruiser among red granite boulders in the desert, double-diamond trail markers and the trail sign behind"><br><sub>Tortoise Domes in Sunfall Basin</sub></td>
    <td width="50%"><img src="docs/readme/multiplayer.webp" alt="Two players' trucks on a coastal trail, the other player's car with its name tag above it"><br><sub>Multiplayer: another player's truck and name tag on your screen</sub></td>
  </tr>
</table>

## What's in it

- **Six maps:** Trail Park, The Gauntlet, Coralume Island, Sunfall Basin, Brimfrost Valley and the Race Track
  (see *Maps*).
- **Rated trails**, green / blue / black / double black / triple black, with signs, markers, start and finish
  gates. Runs are one-way and timed, with splits on The Gauntlet and the side courses.
- **Nine double-black set-piece trails**, each a run of named obstacles (domes, spines, squeezes, chockstones,
  pour-overs, potholes, a stone arch) rather than repeated ledges, and **two triple blacks** on Coralume Island
  (winch walls, a waterfall climb, deep mud with rock in it).
- **Three rigs:** the Trail Pickup, the Cruiser 76 and the Rally Sedan.
- **Garage:** paint and wheel colour, tyres, tread and studs, start pressure, lift, springs, damping, travel, engine,
  gearing, diffs and armour, saved per rig.
- **Drivetrain you drive:** a manual gearbox, high and low range, 2WD / 4WD, front and rear lockers, an
  auto-clutch you can turn off (and stall), and on-board inflation to air down for rock and up for the road.
- **Winches and recovery posts:** a front and a rear winch on every rig: hook a tree, a big rock or a recovery
  post ahead or behind and winch yourself out, forwards or backwards.
- **Damage:** crumpling bodywork, broken glass and lamps, bent suspension, a holed radiator, a seized engine.
- **Mud** that ruts and bogs you down, and stays on the truck until a ford washes it off.
- **Snow and ice:** powder you sink into and plough through, tracks that pack down firmer, drifts that belly
  you out, and ice where the brakes and the throttle need a light foot (or studded tyres).
- **Backspace respawns** a repaired truck at the start of the crawl you began; **J** jumps to any spawn point.
- **Multiplayer rooms** for up to 8 players: see each other's trucks with name tags, winch each other, see each
  other's mud and paint, compare run times. Browser to browser, no server of ours and no account.
- **Graphics settings** (F10): Auto, Low, Medium or High, pixel size, picture look, volumes.

## Maps

- **Trail Park:** graded roads and five rated trails: green Pinyon Two-Track, blue Granite Steps and Bog Run,
  black Boulder Alley, and double-black Widowmaker Falls.
- **The Gauntlet:** one 783 m double-black trail up a mountainside in 12 timed stages (Twister Flats, Crooked
  Stairs, The Spine, The Slot, Chockstone Chimney and more), with a bypass track, plus three side courses:
  Broken Slab (blue), Camber Ridge (black, an off-camber traverse) and Cobble Gully (double black).
- **Coralume Island:** a jungle volcano in the sea. A paved coast road and mountain pass, dirt roads, beaches,
  a lighthouse, and eight crawls: green Cliffside Ledge, blue Riverbed Run, black Basalt Garden, three double
  blacks (Ember Stairs, Smokehole Ridge, Fernfall Gorge) and two triple blacks where the winch is part of the
  trail: Caldera Wall (switchbacks up the north flank, a winch wall, a knife-edge shelf on the caldera rim) and
  Riptide Ravine (through the surf, a mangrove bog, a waterfall climb up a jungle ravine).
- **Sunfall Basin:** an open desert ringed by red cliffs, with a dune field (deep sand: air down, carry
  momentum), a dry lake, an arch to drive under and seven crawls: green Coyote Wash, blue Saffron Sea Crossing
  and Whaleback Slickrock, black Knucklebone Canyon and three double blacks (Redwall Stairway, Goblin Reef,
  Tortoise Domes).
- **Brimfrost Valley:** a snowbound mountain valley. Plowed roads (iced on the climbs), an ice road straight
  across the frozen Glasswater lake, deep drifts in the lee of wind-combed ridges, and four crawls on snow and
  ice: green Pinewood Drifts, blue Silver Creek Bed (a frozen creek), black Windslab Traverse and double-black
  Icefall Stair (glazed granite set pieces).
- **Race Track:** the Dust Bowl Circuit, 1.3 km of dirt with jumps, whoops, a rock garden and a splash; laps,
  checkpoints and best laps.

Pick a map in the menu, or open it directly with `?map=park|crawl|jungle|desert|snow|race`.

## Rigs

| Rig | What it is |
|---|---|
| Trail Pickup | Lifted mid-size double cab. Independent front, solid rear with a locker, 6-speed manual. |
| Cruiser 76 | Boxy old-school 4x4 wagon. Solid axles, front and rear lockers, a torquey diesel. The best crawler. |
| Rally Sedan | Turbo rally car. Independent all round, permanent AWD, no low range. Fast on roads, hard work on rock. |

## Controls

| Input | Action |
|---|---|
| W / S | throttle / brake |
| A / D (or Left / Right) | steer |
| Arrow Up / Down (or PageUp / PageDown, mouse wheel) | shift up / down |
| Space | clutch (hold) |
| Shift | crawl throttle (35%) |
| R | high / low range |
| F | 2WD / 4WD |
| Q / E | front / rear locker |
| [ / ] | air down / up (tap for the next stop, hold for any pressure); T: crawl / road pressure |
| P | parking brake (every fresh truck starts with it on) |
| B | handbrake (hold) |
| I / C | start the engine / auto-clutch on or off |
| K | winch: tap to pick an anchor, hold to hook up |
| U / O / L | winch in / pay out / unhook |
| ; | front / rear winch (the rear one picks anchors behind; with the line stowed) |
| Backspace | respawn, repaired: the start of the crawl you began, else your last spawn |
| Shift + Backspace (or Delete) | back on your wheels where you are, repaired; the run counts as assisted |
| Y | restart the trail (The Gauntlet: the stage) you are on |
| J | spawn points |
| M | map and waypoints |
| V / Z / X / mouse drag | camera / zoom / orbit |
| 1 | headlights: off / low beam / high beam |
| N | mute |
| H | help (every key) |
| F10 | settings |
| Esc (or Tab) | pause menu |

A gamepad works too: RT / LT pedals, RB / LB shift, X clutch, B handbrake, A parking brake, Y range, D-pad
up 4WD, left / right lockers, down respawn, View camera, Start pause, R3 map, L3 headlights.

Time of day passes on every map while you drive (day length 24 minutes by default; the dark hours pass twice
as fast, so a whole day takes about 20 real minutes). Settings
(F10) sets the time of day, the day length (12, 24, 48 or 96 minutes) or stops the clock; the minimap
shows the time. For screenshots and tests: `?time=21:30` starts at that hour with the clock stopped
(`&clock=run` lets it run), `?lights=1` or `2` starts with low or high beam.

## Run it locally

You need Node.js 20+.

```bash
npm install
npm run dev      # http://localhost:5199
npm run build    # static site in dist/
```

Built with [Three.js](https://threejs.org/) for rendering and [Rapier](https://rapier.rs/) for rigid bodies,
plus a custom tyre and drivetrain solver; multiplayer uses [Trystero](https://github.com/dmotz/trystero) (WebRTC,
with public Nostr relays for the handshake). Pushing to `main` deploys the site.

The repo also has an Electron shell that packages the game as an offline Windows app. It is for developers and
not published; how to build and test it is in [docs/DESKTOP.md](docs/DESKTOP.md).

More detail for working on the game: [docs/HANDOFF.md](docs/HANDOFF.md) (state of every system, open problems,
playtest checklist), [docs/ART_STYLE.md](docs/ART_STYLE.md), [docs/MODELING_SPEC.md](docs/MODELING_SPEC.md),
[docs/ASSETS.md](docs/ASSETS.md).

## What's simulated

- **Suspension:** solid axles on links (articulation, diff hang-ups, axle wrap) or independent double-wishbone
  style, with springs, dampers, bump stops and anti-roll bars.
- **Drivetrain:** engine torque curve with an idle governor, a clutch you can slip or stall, a manual gearbox,
  a 2-speed transfer case, 2WD / 4WD, open, limited-slip or locked diffs, all solved as one exact constraint
  system each physics step, so 80:1 crawl ratios stay stable.
- **Tyres:** a custom friction model on every contact patch, so a tyre pushing into a rock face can climb it.
  Grip and side force share one friction budget, and grip varies by surface (rock, dirt, gravel, sand, mud).
- **Tyre pressure:** air down and up while driving, from about 8-10 psi crawl pressure to 32-36 psi road
  pressure. Lower pressure grips rock better and floats on mud and sand; it costs drag, steering and cornering
  at speed, and a hard corner below about 14 psi can pop a bead off the rim.
- **Crash damage** (`src/damage/`): crawling, bumps and small drops are damage-free; real impacts crumple the
  body through a deformation cage at the contact point, and where the hit lands decides what breaks (radiator,
  engine, a corner's suspension, a driveshaft, the oil pan). The engine board on the HUD shows it coming.
- **Terrain:** a 1 m heightfield with humps, ruts and potholes, plus embedded rocks for the sub-metre bumps;
  fixed rock for the obstacles; small loose stones that tyres kick and roll.
- **Mud and sand:** tyres sink by their load and footprint, plough ruts that stay, and dig in when they spin;
  the desert's dunes carry a sand depth. Brimfrost Valley's snow is the same machinery with its own character:
  little spring-back, tracks that pack firmer with each pass, low pressure for flotation, bellying in drifts.
- **Ice:** grip about 0.12 rolling and 0.07 sliding (packed snow 0.30), so a locked wheel keeps sliding and a
  stop from 50 km/h takes over 100 m; studded tyres bring it to about 0.34 / 0.27.
- **Water:** fords, creeks and shallow surf are drivable; on Coralume Island deep sea tows you back to a road.

Two more rigs, the Billy Goat rock buggy and the Mule expedition truck, are parked until they get Blender models:
their specs stay in `src/specs.js` with `enabled: false`.

## Tests

Headless physics checks run in Node (rig ids are in `src/specs.js`), for example:

- `node test/brake.mjs`: braking distances
- `node test/slopehold.mjs`: parked on slopes, every rig and surface, must not creep
- `node test/winch.mjs`: the winch (the Pickup winched up the Chockstone Chimney, a truck winched out of Bog Run,
  tension cap and stall, slack line, angled pull, clean-up, the rear winch)
- `node test/recovery_points.mjs`: recovery posts on every map
- `node test/damage.mjs`, `node test/crash.mjs`, `node test/slowcrawl.mjs`: damage, crash scenarios on the real
  bodies, and no damage from slow crawling
- `node test/tyrepressure.mjs`, `node test/mud.mjs`, `node test/sand.mjs`, `node test/snowice.mjs`: tyre pressure, mud, deep sand,
  snow, ice and studs
- `node test/ledgeclimb.mjs`, `node test/tipangle.mjs`, `node test/stairgrade.mjs`: what each rig can climb and
  where it tips
- `node test/trails.mjs <rigs> <seconds>` (`MAP=park|jungle|desert`), `node test/crawl.mjs <rigs>`,
  `node test/coursedrive.mjs <course>`, `node test/setpieces.mjs`, `node test/piecedrive.mjs`: autopilots on the
  trails, The Gauntlet, the side courses and every set piece
- `node test/crawlcheck.mjs`, `node test/coursecheck.mjs`, `node test/junglecheck.mjs`,
  `node test/desertcheck.mjs`: each map by the numbers (grades, steps, junctions, edges)
- `node test/spawns.mjs`, `node test/respawn.mjs`, `node test/trailname.mjs`, `node test/trailends.mjs`: spawn
  points, Backspace, which trail you are on, one-way runs
- `node test/net_protocol.mjs`, `node test/net_interp.mjs`, `node test/net_tow.mjs`: multiplayer messages,
  interpolation and player-to-player winching
- `node test/local_paths.mjs`, `node test/blocklist_names.mjs`: repo hygiene

Browser checks use Playwright with a Chromium path in `CHROME` and a dev server (`npx vite --port <port>`), for
example:

- `CHROME=<chrome.exe> PORT=<port> node test/hud.mjs`: the HUD (shifter, parking brake, pause, map waypoints,
  trail toasts, race laps)
- `CHROME=<chrome.exe> PORT=<port> node test/garagepaint.mjs`: garage paint and wheel colour
- `CHROME=<chrome.exe> PORT=<port> GPU=1 node test/net_browser.mjs`: two browsers in a room over a loopback
  transport (join by link, trucks, names, a finish announced, winching, mud, paint)
- `CHROME=<chrome.exe> PORT=<port> node test/respawnbrowser.mjs`, `test/spawnsbrowser.mjs`,
  `test/markershots.mjs`, `test/pieceshots.mjs`: respawn and spawn points in the game, screenshots of every map
  and set piece
- `CHROME=<chrome.exe> PORT=<port> GPU=1 node test/readmeshots.mjs`: regenerates the images on this page
  (`docs/readme/`)
