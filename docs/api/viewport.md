# Viewport

Time window shared by views. In a widget it is `ml.viewport`; pass one to several views or widgets to
[share it](several-players.md#share-zoom-and-scroll).

```ts
new Viewport({ maxPxPerSecond: 1500, tailPadding: 1, follow: "anchor", followAnchor: 0.25, followCatchUp: 1, comfortPxPerSecond: 80, zoomAnimationMs: 250 }) // the defaults
```

## State

| | |
|---|---|
| `pxPerSecond`, `scrollTime`, `endTime`, `width`, `duration` | What is on screen. |
| `isFitted: boolean` | True while the whole timeline fits; false once zoomed in. |
| `timeToX(t)`, `xToTime(x)` | Time ↔ x in content pixels. |
| `on("change", fn)` | Zoom or scroll changed. |

## Zoom and scroll

| | |
|---|---|
| `fit(emit?, animate?)` | Show the whole song. |
| `zoom(factor, anchorTime?, animate?)` | Zoom in (> 1) or out. |
| `zoomComfort(time?, animate?)` | Zoom to a readable scale, `comfortPxPerSecond`. |
| `toggleZoom(time?, animate?)` | Fitted → `zoomComfort`, else `fit` (the Z key). |
| `showRange(t0, t1)`, `setView(scrollTime, pxPerSecond?, animate?)`, `scrollBy(px)` | Go to a place. |
| `comfortPxPerSecond`, `zoomAnimationMs` | Settings (mutable). |

`animate = true` glides over `zoomAnimationMs`; `animating` is true meanwhile. A step during a running animation starts from
its target, so quick presses add up.

## Following the playhead

| | |
|---|---|
| `follow`, `followAnchor`, `followCatchUp` | Settings (mutable). See [Follow modes](widget-use.md#follow-modes). |
| `toggleFollow()` | Following off, or back on in the mode it had (the `"follow"` button and the F key). |
| `stopFollowing()` | Following off; `toggleFollow()` restores the mode. |

Both emit `"follow"`.

## For your own views

|  |  |
|---|---|
| `setExtent(view, end, "fit" \| "grow", animateMs?)`, `revealEnd` | Views report how far their content reaches; the timeline length is the largest. `revealEnd` = right edge of the timeline while fitted (Infinity when zoomed), to keep growing content on screen while the zoom eases. |
| `setDuration(d, keepZoom = false, animateMs = 0)` | Set the length. Re-fits unless `keepZoom` is `true` and the view is zoomed in, or `"always"`; `animateMs` eases the re-fit. |
| `scrollByHand(dx, playing)` | Scroll for a gesture of the user (wheel, touch pan, fling, pinch). With `playing` it also stops following, which would pull the view straight back. |

When following is turned back on in the middle of a gesture, the rest of that gesture is ignored (trackpad momentum until it
pauses for 150 ms; a touch fling stops), so following stays on.
