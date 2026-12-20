# Wireburn

A first-person blade-and-gun movement shooter that runs in the browser. Slide, dash, vault, wallrun and grapple through a
rain-soaked neon city that breaks apart around you, cut down drones and armoured bots, block shots with your sword, and call down
a giant mech. Build a loadout in the Armory: the sword or one of 30 guns with swappable attachments, a sidearm, an anti-frame
launcher, and one of six mech frames. Play solo waves, or multiplayer with friends: free-for-all, 1v1 duels, 3v3 squads and
5v5 teams.

**Play:** https://thatsalotofbees2.github.io/wireburn/

Open the page and pick **Solo** (then **Play**), or **Multiplayer** to see who is online and join a room. A mouse and keyboard
are needed.

## Controls (rebind them in Settings)

| Key | Action |
| --- | --- |
| W A S D | Move |
| Space | Jump / wallrun (in a mech: jetpack) |
| Shift | Dash |
| C | Slide; 3 m or more in the air: ground slam |
| Left mouse | Fire, or swing the sword (in a mech: fire) |
| Right mouse | Aim down sights; with the sword: hold to block shots, press just before a hit to parry (in a mech: rockets / ability) |
| 1 2 3 / mouse wheel | Primary, secondary, anti-frame weapon |
| R | Reload |
| F | Quick melee |
| Q | Grapple |
| V | Call your mech |
| E | Get in / out of the mech |
| Esc | Pause |

The Armory (main menu or pause) picks your weapons, their attachments and your mech frame.

## How multiplayer works

There is no game server. The players' browsers connect straight to each other (WebRTC, peer to peer) with the
[Trystero](https://github.com/dmotz/trystero) library. To find each other they use a few public Nostr relays, which only pass the
short connection handshake along; everything in the game then goes directly between browsers. Nobody needs an account, an e-mail
or a key, and nothing is installed.

- Everyone who opens the Multiplayer tab shares one lobby: the server list shows who is online and the public rooms. A private room is not
  listed; friends join it with its code.
- If no relay can be reached (offline, or a network that blocks them), the Multiplayer tab says it isn't available and solo still
  works. **Retry** reloads the page.

Privacy: **opening the Multiplayer tab joins the lobby.** From then until you close the tab, your browser connects straight to
every other browser in the lobby (up to 64), and those players can see your IP address, as in any peer-to-peer game; so can the
public relays. If you only play solo and never open the Multiplayer tab, the page connects to no one. The game keeps your callsign,
settings and progress in this browser's local storage; after you leave a room and join it again, the networking library also
creates an empty IndexedDB database (`trystero_identity_v1`).

Limits:

- There is no relay (TURN) server for the game data. Two players behind strict networks (some school, office or mobile networks,
  symmetric NAT) may not be able to connect to each other; try another network.
- Every player connects to every other player: in the lobby and in a room. A 4-player match uses about 15 to 30 KB/s upload per
  player (the room's host sends the most).
- The lobby holds 64 players. When it is full, a newcomer's server list stays empty (solo still works); try again later.
- There is no referee: each browser checks the hits it receives against limits, but a modified client can still cheat, take over
  as a room's host, or fill the lobby.
- A player who closes the tab leaves at once; one whose connection drops disappears within about 10 seconds; one whose tab stops
  responding (frozen, or a debugger) is kept for 30 seconds in case it comes back.

## Credits

- Sound effects: [Kenney](https://kenney.nl) (CC0), see `sfx/LICENSE-kenney.txt`.
- [three.js](https://threejs.org) r128 (MIT), loaded from cdnjs and jsDelivr.
- [Trystero](https://github.com/dmotz/trystero) 0.27.0 (MIT) and its dependency @noble/secp256k1 (MIT), loaded from jsDelivr.
- Font: Chakra Petch (SIL Open Font License), from Google Fonts.
