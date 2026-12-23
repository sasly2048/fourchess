# 4 Player Chess

Four-player chess on a 14x14 cross-shaped board, in one HTML file with no build step.

**Play:** https://sasly2048.github.io/fourchess/

- **Local:** pass one device around, or use Rotate to turn the board.
- **Online:** press "Play online", share the link, and tap a colour chip to take a seat.

## Rules

- Play passes Red, Blue, Yellow, Green. Capture a king to knock that player out; the last king standing wins.
- There is no checkmate: a king in danger is highlighted, but you may still leave it there.
- Pawns promote to a queen automatically. There is no castling or en passant.

## Online play

Moves are relayed through the public [ntfy.sh](https://ntfy.sh) service, and each client replays the
room's message log. Anyone with the room code can read or join the game, and a game is lost once ntfy
drops its cached messages, so finish a match in one sitting.
