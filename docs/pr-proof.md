# PR Proof Videos

Every pull request that changes UI, layout, theming, or interactive behavior should include a short proof video recorded against the built app (`dist/index.html`). Screenshots catch static bugs; video catches flicker, lag, scroll jumps, broken drags, clipped overlays, and bad states that static tests miss.

## Quick start

Build first, then record:

```sh
npm run build
npm run proof -- --preset desktop   # 1440x900 desktop tour -> .shots/proof/proof-desktop.mp4
npm run proof -- --preset phone     # 390x844 phone tour    -> .shots/proof/proof-phone.mp4
npm run proof -- --preset all       # both desktop and phone
```

Videos are written to `.shots/proof/` (which is gitignored so binaries never enter git history). When `ffmpeg` is installed, Playwright's recording is transcoded to a GitHub-ready H.264 `.mp4`; otherwise the `.webm` is kept.

## Recording a PR-specific scenario

For a bug fix or new feature, write a short scenario script in `.shots/` (untracked) that exercises the exact interaction your PR changes, and pass it to `--scenario`:

```js
// .shots/my-fix.mjs
export const colorScheme = 'dark'; // or 'light'
export const phone = false;        // true for 390x844 touch viewport

export default async function (ctx) {
  await ctx.caption('1. Reproduce the flow');
  await ctx.enter('a = 2');
  await ctx.enter('y = a sin(x)');

  await ctx.caption('2. Drag the slider and verify live update');
  const slider = ctx.page.getByRole('slider', { name: 'Value for a' });
  const before = await slider.getAttribute('aria-valuenow');
  await ctx.dragSlider(slider, [0.85, 0.25, 0.6]);
  const after = await slider.getAttribute('aria-valuenow');
  ctx.assert(before !== after, `slider moved from ${before} to ${after}`);
}
```

Run it:

```sh
npm run proof -- --scenario .shots/my-fix.mjs --name slider-fix
```

### Scenario helper API (`ctx`)

- `ctx.page` — the Playwright `Page`
- `ctx.caption(text)` — shows a subtle step pill (`data-lg-ignore=""`, so it never affects WebGL glass)
- `ctx.enter(expr)` / `ctx.type(text)` / `ctx.press(key)` — real keyboard interaction
- `ctx.click(target)` / `ctx.hover(target)` — glides the visible pointer overlay to the element and interacts
- `ctx.drag(from, to, steps)` — smooth pointer drag (for graph panning, 3D orbit, bottom sheets)
- `ctx.dragSlider(target, [0.8, 0.2, 0.5])` — drags a slider across normalized positions
- `ctx.pause(ms)` — hold briefly so the reviewer can read the state
- `ctx.assert(condition, label)` — records verified checks into the PR proof summary and fails loudly if false

## Built-in anti-slop gates

`scripts/record-proof.mjs` enforces three checks automatically:

1. **Real built bundle**: always records `dist/index.html`, never a mocked harness.
2. **Zero runtime errors**: fails non-zero if any `pageerror`, `console.error`, or failed network request happens during the recording.
3. **Structured proof summary**: writes `.shots/proof/<name>.json` and prints a ready-to-paste Markdown block with viewport, duration, error count, verified assertions, and exact reproduction command.

## Attaching to a pull request

1. Never commit `.mp4` or `.webm` files into the repository.
2. Drag the generated `.shots/proof/<name>.mp4` into the GitHub PR description or a review comment (GitHub hosts and plays H.264 `.mp4` inline), and paste the printed `### Visual / Interactive Proof` snippet underneath.
3. For on-demand CI recordings, trigger the **CI** workflow (`workflow_dispatch`) with `proof: true` and download the `proof-videos` artifact.

## What makes a good proof video

- **10–30 seconds**, focused on what actually changed.
- **Real interactions** (typing, clicking, dragging, switching themes), not just seeding state via `window.slopculator.setLines`.
- **Both themes / viewports** whenever a change touches glass, contrast, or responsive layout.
- **Watched before sharing**: inspect the video or key frames before opening the PR so obvious glitches never reach review.
