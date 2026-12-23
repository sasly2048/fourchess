# Fourchess

Four-player chess on a 14x14 cross-shaped board. Plain HTML, CSS and JavaScript: no build step, no dependencies.

**Play:** https://sasly2048.github.io/fourchess/

- **Play here:** any mix of people sharing one device and easy, medium or hard bots. Undo included, and an unfinished game can be continued later. Works offline once opened.
- **Play online:** create a room, share the link, and each friend takes a seat. Leaving or losing connection is fine; opening the link again brings you back to your seat.
- Optional clocks, resign, draws, move list, captured pieces, sound, keyboard control.

## Modes

| Mode | How it is won |
| --- | --- |
| Free for all | Most points: captures, checkmates (20) and checking several kings at once (5 or 20) |
| Teams | Red and Yellow against Blue and Green; first checkmate wins |
| Last king | No points, last player standing |

All normal chess rules apply, including castling, en passant, promotion choice, checkmate and stalemate. Play passes Red, Blue, Yellow, Green.

## Code

| File | Job |
| --- | --- |
| `js/engine.js` | Rules, as pure functions on a plain game object |
| `js/ai.js`, `js/bot-worker.js` | Bots, run off the main thread |
| `js/room.js` | Turns a room's message log into its state |
| `js/net.js` | Signs messages and talks to the room server |
| `js/app.js` | Screens, board, input |
| `server/` | Room server: a Cloudflare Worker with one Durable Object per room |

Every message is signed by the browser that sent it and every browser replays the same log, so nobody can move for someone else, and the server does not need to know the rules.

## Run it

    npm test                          # rules, bots and rooms
    python -m http.server 8000        # then open http://localhost:8000
    cd server && npx wrangler dev --port 8788   # needed for online play on localhost

## Deploy the room server

    cd server && npx wrangler login && npx wrangler deploy

Put the address it prints into `SERVER` in `js/net.js`. Online play does not work until this is done.
