# Design system

One stylesheet (`frontend/src/styles.css`), one file of building blocks (`components/ui.tsx`), one of icons. The same
frontend is the web and the phone app. The bones are openRunning's (large titles, grouped lists, cards, bottom sheets,
one motion curve); the colours are openHealth's own, because here colour has a job.

## Colour means a measure

**The interface is ink on quiet surfaces. A colour is always a measure, and a measure always has the same one**: on its
card, its row in Health, its icon in the menu, its chart, the shared image and its animation while a band takes it.

- What can be pressed (buttons, the chosen tab, chips) is ink: `--acc` (nearly white on dark, nearly black on light).
- `--brand` (pink) is only the logo.
- `--red`, `--orange`, `--green` are states (wrong, look at it, right), always with a word or an icon beside them.
- Text is in the label tokens, never in a measure's colour; the coloured mark beside it says which one it is.

| Measure | Token | Dark | Light |
|---|---|---|---|
| Sleep | `--d-sleep` | `#a78bfa` | `#7c4fe0` |
| Activity | `--d-activity` | `#c0e63c` | `#7c9400` |
| Heart rate, ECG | `--d-hr` | `#ff5650` | `#e5342b` |
| Oxygen | `--d-spo2` | `#64d2ff` | `#0a8bd0` |
| Weight | `--d-weight` | `#2fd9bd` | `#0c9484` |
| Blood pressure (its diastolic: `--d-dia`) | `--d-sys` | `#4f8dff` | `#2467ea` |
| Variability | `--d-hrv` | `#30d158` | `#1c9a42` |
| Stress | `--d-stress` | `#ffb93c` | `#b98200` |
| Skin temperature | `--d-temp` | `#ff8636` | `#e06410` |
| Estimated blood pressure (a band's) | `--d-cuffless` | `#f564c6` | `#cb2591` |
| Lab tests | `--d-labs` | `#a3b1c6` | `#64748b` |

Every one is at least 3:1 on its card. Those seen together in one chart (the stages of sleep, systolic and diastolic,
body composition) were also checked against each other for colour-blind eyes, in both themes, and always carry a legend:
check again before changing one. The light theme has its own steps, not the dark ones turned around.

In code: `lit(color)` in `ui.tsx` sets `--c`, and `.lit`, `.icon-sq` and `.tcard` take their tints from it. A new measure
is a `--d-…` token in both themes and an entry in `lib/cardText.ts` (`CARD_COLORS`, `CARD_NAMES`); a band's, in
`lib/bandText.ts` too.

## Where things are

Four places, by how often one goes there:

1. **Today**: the latest of everything, a card each, as the person wants them. The first card is the buttons to measure.
2. **Health**: every measure by the part of the body, with its latest value; what has nothing yet, together at the end,
   each saying where it comes from.
3. **Activity**: the week and the calendar, then the details.
4. **You**: a list of what can be set, each row with how it stands now; a screen behind each (`views/Settings.tsx`).

- **The latest value comes first**, big; then how it goes; then the averages, the history and the notes.
- **One way to add**: the round button (a computer: "New reading" at the side). It opens the menu, or goes straight to the measure
  of the screen it is on.
- A screen with nothing says where its data comes from and has the button that gets it.
- Going back is instant and keeps the place: what the main screens showed stays in memory (`useData`'s `keep`).
- On a computer (from 1000 px) the tabs go to the side and the cards take the width; the lists go in two columns.

## Today's cards

`core/today.ts` has the cards there are, their first order and which come hidden; `views/TodayEdit.tsx` (`/cards`) is where they
are chosen. The choice is in the profile, so the app and the web show the same, with a copy on the device for when there is
no connection or the server is older (`lib/todayCards.ts`).

- A card shows only when it has something to say; one that is on and empty is not a hole.
- `WIDE` cards take the width of a phone; the others go two by two, and one left alone takes the row.
- A new card: its id in `CARDS`, name and colour in `lib/cardText.ts`, icon and drawing in `components/TodayCards.tsx`.
  Those who already chose theirs get it after the card it follows at first.

## Type, shape and motion

- The system's font. Title 34, card titles 17 / 600, rows 17, second lines 13, chart labels 11. Titles of groups are written
  as sentences, not in capitals. Numbers that change use tabular figures (`.num`), the unit small beside them.
- Radii 8, 12, 14 (lists), 18 (cards), 24 (sheets); pills and chips fully round. A target is at least 44 px.
- One curve, `--ease`; 140 ms for a press, 220 ms for a change on screen, 420 ms for a screen. Nothing keeps moving on a screen
  that stays open, except what is being measured. `prefers-reduced-motion` stops it all.

## The image to share

`ShareButton` (`components/ShareSheet.tsx`) goes at the end of the heading of a card with a chart, and takes a `ShareModel`: what the
image can say, already written (title, value, figures, chart, readings). `lib/shareCard.ts` places it for each template and size
and paints it; `lib/shareColors.ts` has the colours, those of `styles.css` again because a canvas knows no variables
(`shareCard.test.ts` compares them, and checks that nothing overlaps or leaves the image).

- The measure's colour is the highlight, or the whole paper in the look "in colour"; there everything else goes in shades of the
  text. Whatever is picked, a highlight that would vanish into the paper goes in the text's colour.
- A story keeps its top and bottom free: Instagram puts its own things there. Over a photo, the text stays in the lower half.
- The dates are written whole, never "today": the image is seen later. What a band estimates says it is the band's.

## Without numbers

The eye on a chart hides the figures of all of them (`lib/chartNumbers.ts`): the shape and the dates stay, and the cards say which
way it goes. A new chart or card has to respect it. An image to share starts without them too, and there they can be put back.
