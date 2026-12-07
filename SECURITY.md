# Security policy

LowRange is a game with no server and no accounts: a static web app and a Windows desktop build
(Electron). Settings, best laps, garage builds and your multiplayer name are stored only on your
machine. The one network feature is **multiplayer rooms**, and nothing goes over the network until
you join a room yourself.

## Multiplayer: what it shares

Multiplayer is peer to peer. When you create or join a room:

- **The other players in the room see your public IP address.** The games connect directly to each
  other (WebRTC), with no relay server in between. They also see your name, map, truck and where you
  are driving.
- Your game finds the others through public Nostr relays (the list is in `electron/relays.json`). Those
  relays see your IP address and that you are in a room. Public STUN servers (Google, Cloudflare,
  Nextcloud) see your IP address while the connection is set up.
- **A room is not private.** The 6-character room code is short enough that someone who reads the
  public relays can work it out and join. Only play in a room with people you are happy to share your
  IP address with, and leave the room (Multiplayer > Leave room) when you are done.
- An invite link only opens the Multiplayer panel. Nothing connects until you press Join.
- The only thing another player can do to your truck is the winch line you accepted (Enter); L lets go
  at any time. Everything other players send is checked and rate-limited, and their text is never
  treated as HTML.
- The desktop app lets the game open web connections only while you are in a room, and only to those
  relays (the direct WebRTC connections to the other players are made by the game only while in a room).

## Supported versions

Only the latest commit on `main` and the most recent desktop build are supported. Fixes are
not backported.

## Reporting a vulnerability

Please report privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue for something exploitable. If private
reporting is unavailable, open an issue titled "Security contact request" with no details and
you will be contacted.

Useful reports include the version or commit, the platform (browser or desktop), the steps
to reproduce, and what an attacker gains. You can expect an acknowledgement within a week.

## In scope

- Multiplayer: anything another player (or a modified game in your room) can send that crashes or
  freezes your game, reaches HTML or script, moves your truck without the line you accepted, or reads
  or changes anything on your machine; ways into a room without its code beyond the one described above.
- The desktop shell (`electron/`): escaping the sandbox or context isolation, reading files
  outside the app through the `app://` scheme, opening arbitrary URLs or programs, reaching
  the network beyond the multiplayer relays, or driving a shipped build remotely.
- Script injection into the game page, from URL parameters, saved data or model files.
- The build and release pipeline, and secrets or personal data committed to the repository.

## Out of scope

- Cheating, editing your own saves or best laps, or modding your own install. In multiplayer this
  includes other players announcing fake run times.
- Other players in your room seeing your IP address (that is how peer-to-peer connections work), and
  griefing that needs no exploit (a room's members can fill it or decline your winch line).
- Attacks that need an attacker who can already run programs as you on your machine.
- Windows SmartScreen warnings on the unsigned desktop build (a known limitation).
