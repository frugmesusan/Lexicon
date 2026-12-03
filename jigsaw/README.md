# Jigsaw

Jigsaw puzzles of classic paintings. Everything runs on your phone. The paintings are saved in the `paintings` folder in this repo, so the app never needs to reach a museum. Your progress stays in this browser.

## Install on the iPhone

1. Open `https://frugmesusan.github.io/Lexicon/jigsaw/` in Safari.
2. Tap Share, then Add to Home Screen.
3. Use only the Home Screen icon from then on. It keeps its own storage, separate from Safari.

## Playing

- Choose how many pieces (12, 24, 48, 80 or 120), then tap a painting, or tap Surprise me. The grid is fitted to each painting, so the count is close, not exact.
- Pieces start in two trays, above and below the empty board.
- Drag a piece with one finger. Let go near its spot and it clicks into place.
- Drag empty space to move the table. Pinch to zoom.
- Bottom bar: see the whole table, zoom to the board, show edge pieces, show a faint picture on the board, tidy the loose pieces (edge pieces first).
- The eye button shows the painting. The menu has About this painting, Tidy and Start over.
- Your puzzle saves as you go. Open the app and tap Continue.

## Add more paintings

On GitHub open the repo, then Actions, then "Fetch paintings for the Coloring Book", then Run workflow. Enter a larger count and type `jigsaw` as the target. The job downloads public-domain paintings from the Art Institute of Chicago into `jigsaw/paintings` and keeps the ones already there.
