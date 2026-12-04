# Puzzle Paintings

Puzzle Paintings is a set of jigsaw puzzles of classic paintings. Everything runs on your phone. The paintings are saved in the `paintings` folder in this repo, so the app never needs to reach a museum. Your progress stays in this browser.

## Install on the iPhone

1. Open `https://frugmesusan.github.io/Lexicon/jigsaw/` in Safari.
2. Tap Share, then Add to Home Screen.
3. Use only the Home Screen icon from then on. It keeps its own storage, separate from Safari.

## Playing

- Choose a level (Medium 200 pieces, Hard 400, Expert 600), then tap a painting, or tap Surprise me. The grid is fitted to each painting, so the count is close, not exact.
- Pieces start in two trays, above and below the empty board.
- Drag a piece with one finger. Let go near its spot and it clicks into place.
- Put two pieces that belong together next to each other anywhere on the table and they stick. Move the chunk as one, add more pieces to it, and drop it near its place on the board to lock the whole chunk.
- Hold a piece near the edge of the screen and the table scrolls, so you can carry it across a big puzzle.
- Drag empty space to move the table. Pinch to zoom.
- Bottom bar: see the whole table, zoom to the board, show edge pieces, show a faint picture on the board, sort the loose pieces (edge pieces first; chunks stay where they are).
- The eye button shows the painting. The menu has About this painting, Tidy and Start over.
- Your puzzle saves as you go. Open the app and tap Continue.

## Add more paintings

On GitHub open the repo, then Actions, then "Fetch paintings for Puzzle Paintings", then Run workflow.

- To find new paintings, enter a larger count and leave the target as `jigsaw`. New paintings are added to `jigsaw/paintings`.
- To download the larger copies used for the 400 and 600 piece puzzles, set the target to `jigsaw-hires`. They go in `jigsaw/paintings/hi`.