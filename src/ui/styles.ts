const CSS = /* css */ `
/* derived scales: radius sm/md/lg, type sm/md/lg (see theme.ts FONT_SCALE) */
.ml-root,.ml-menu,.ml-cp,.ml-tooltip{--ml-radius-sm:calc(var(--ml-radius,6px) * .67);--ml-radius-lg:calc(var(--ml-radius,6px) * 2);--ml-font-size-sm:calc(var(--ml-font-size,13px) * .9);--ml-font-size-lg:calc(var(--ml-font-size,13px) * 1.08)}
.ml-root{position:relative;box-sizing:border-box;background:var(--ml-background);color:var(--ml-text);font-family:var(--ml-font);font-size:var(--ml-font-size);border-radius:var(--ml-radius-lg);overflow:hidden;border:1px solid var(--ml-border);-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;outline:none}
.ml-root *,.ml-root *::before,.ml-root *::after{box-sizing:border-box}
.ml-root button{font:inherit;color:inherit}
/* keyboard focus: one ring for every control (mouse clicks don't show it) */
.ml-root :focus-visible,.ml-menu :focus-visible,.ml-cp :focus-visible{outline:2px solid var(--ml-accent);outline-offset:1px}
.ml-root:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--ml-accent)}
.ml-strip.ml-pickable:focus-visible{outline-offset:2px}
.ml-section+.ml-section{border-top:1px solid var(--ml-border)}
/* 'fill': the track rows shrink (and scroll) to the room the other sections leave; the detail roll sits at the bottom.
   The root itself scrolls only when the container is too short for the roll plus one row. */
.ml-fill{height:100%;display:flex;flex-direction:column;overflow:hidden auto}
.ml-fill>.ml-section{flex:none}
.ml-fill>.ml-tracks-section{flex:0 1 auto;min-height:106px;display:flex;flex-direction:column}
.ml-fill>.ml-tracks-section>.ml-arr{min-height:0}
.ml-fill>.ml-detail-section{margin-top:auto}

/* ---------- transport ---------- */
.ml-transport{display:flex;align-items:center;gap:6px;padding:0 10px;height:44px;background:var(--ml-panel);min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}
.ml-transport::-webkit-scrollbar{display:none}
.ml-transport>*{flex-shrink:0}
.ml-transport>.ml-title,.ml-transport>.ml-status{flex-shrink:1}
.ml-transport .ml-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1;padding-left:6px}
.ml-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;min-width:30px;padding:0 8px;border:0;border-radius:var(--ml-radius);background:transparent;color:var(--ml-text);cursor:pointer;opacity:.85;transition:background .12s,opacity .12s}
@media (hover:hover){.ml-btn:hover{background:var(--ml-hover);opacity:1}}
.ml-btn.ml-on{color:var(--ml-accent);background:color-mix(in srgb,var(--ml-accent) 16%,transparent);opacity:1}
.ml-btn[data-ab=a] .ml-ab-a{color:var(--ml-accent)}
.ml-btn[data-ab=a] .ml-ab-b{opacity:.35}
@media (hover:hover){.ml-btn.ml-on:hover{background:color-mix(in srgb,var(--ml-accent) 26%,transparent)}}
.ml-btn-play{background:var(--ml-control);position:relative}
.ml-btn-play.ml-buffering::after{content:"";position:absolute;top:2px;bottom:2px;left:50%;aspect-ratio:1;box-sizing:border-box;border-radius:50%;border:2px solid var(--ml-border);border-top-color:var(--ml-accent);transform:translateX(-50%);animation:ml-spin .8s linear infinite;pointer-events:none}
@keyframes ml-spin{to{transform:translateX(-50%) rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.ml-btn-play.ml-buffering::after{animation-duration:2.4s}}
.ml-btn svg{display:block}
.ml-btn.ml-busy{opacity:.5;cursor:progress;animation:ml-pulse 1s ease-in-out infinite alternate}
@keyframes ml-pulse{to{opacity:.25}}
.ml-menu{position:fixed;z-index:2147483000;min-width:132px;padding:4px;display:flex;flex-direction:column;background:var(--ml-panel,#1c1c1c);color:var(--ml-text,#e8e8e8);font-family:var(--ml-font,system-ui,sans-serif);font-size:var(--ml-font-size,13px);border:1px solid var(--ml-border,#2a2a2a);border-radius:var(--ml-radius-lg);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:ml-cp-in .12s ease-out}
.ml-menu-label{padding:4px 10px 6px;color:var(--ml-text-dim,#8a8a8a);font-size:var(--ml-font-size-sm)}
.ml-menu-item{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:var(--ml-radius,6px);background:transparent;color:inherit;font:inherit;cursor:pointer;outline:none}
.ml-menu-item:hover,.ml-menu-item:focus-visible{background:var(--ml-hover,rgba(255,255,255,.09))}
.ml-menu-icon{display:flex;flex:none;color:var(--ml-text-dim,#8a8a8a)}
.ml-menu-icon svg{display:block}
.ml-menu-text{flex:1;white-space:nowrap}
.ml-menu-check{flex:none;width:1em;margin-left:12px;color:var(--ml-accent,#8fb0ff);text-align:center}
.ml-menu-item:disabled{opacity:.4;cursor:default;background:transparent}
.ml-time{font-variant-numeric:tabular-nums;color:var(--ml-text-dim);white-space:nowrap;padding:0 6px}
.ml-time b{color:var(--ml-text);font-weight:500}
.ml-status{color:var(--ml-text-dim);font-size:var(--ml-font-size-sm);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ml-status.ml-error{color:var(--ml-danger)}
.ml-spacer{flex:1}

/* ---------- arrangement ---------- */
.ml-arr{position:relative;display:flex;flex-direction:column;background:var(--ml-lane)}
.ml-arr-top{display:flex;flex:none;background:var(--ml-panel);border-bottom:1px solid var(--ml-border)}
.ml-corner{flex:none;display:flex;align-items:center;gap:4px;padding:0 8px;border-right:1px solid var(--ml-border);overflow:hidden;min-width:0}
.ml-corner .ml-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:4px;min-width:0;flex:1}
.ml-ruler-wrap{position:relative;flex:1;min-width:0;cursor:pointer}
.ml-ruler-wrap canvas{display:block}
.ml-loop-clip{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.ml-loop-band{position:absolute;top:0;bottom:0;box-sizing:border-box;min-width:2px;background:color-mix(in srgb,var(--ml-accent) 20%,transparent);border:solid var(--ml-accent);border-width:0 2px}
.ml-loop-handle{position:absolute;top:0;bottom:0;width:12px;margin-left:-6px;cursor:ew-resize;pointer-events:auto;touch-action:none}
@media (pointer:coarse){.ml-loop-handle{width:28px;margin-left:-14px}}
.ml-arr-body{position:relative;overflow-y:auto;overflow-x:hidden;flex:1;scrollbar-width:thin}
.ml-row{display:flex;position:relative;border-bottom:1px solid var(--ml-border)}
.ml-row:last-child{border-bottom:0}
.ml-row.ml-pinned{position:sticky;z-index:1;background:var(--ml-lane)}
.ml-row.ml-pinned-last{box-shadow:0 2px 0 var(--ml-border)}
.ml-header{flex:none;position:relative;display:flex;gap:8px;padding:6px 10px 6px 8px;background:var(--ml-panel);border-right:1px solid var(--ml-border);cursor:pointer;min-width:0;overflow:hidden}
.ml-row.ml-selected .ml-header{background:var(--ml-selected)}
.ml-strip{flex:none;width:4px;border-radius:2px;align-self:stretch;margin:2px 0}
.ml-pickable{cursor:pointer}
.ml-strip.ml-pickable{position:relative}
.ml-strip.ml-pickable::after{content:"";position:absolute;inset:0 -5px}
@media (hover:hover){.ml-strip.ml-pickable:hover{box-shadow:0 0 0 2px color-mix(in srgb,var(--ml-text) 30%,transparent)}}
@media (hover:hover){.ml-chip i.ml-pickable:hover{box-shadow:0 0 0 2px color-mix(in srgb,var(--ml-text) 30%,transparent)}}

/* ---------- color popover (appended to body) ---------- */
.ml-cp{position:fixed;z-index:2147483000;box-sizing:border-box;width:216px;padding:10px;display:flex;flex-direction:column;gap:10px;background:var(--ml-panel);color:var(--ml-text);font-family:var(--ml-font);font-size:var(--ml-font-size);border:1px solid var(--ml-border);border-radius:var(--ml-radius-lg);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:ml-cp-in .12s ease-out}
.ml-cp *{box-sizing:border-box}
@keyframes ml-cp-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.ml-cp-sv{position:relative;height:130px;border-radius:var(--ml-radius);cursor:crosshair;touch-action:none}
.ml-cp-hue{position:relative;height:12px;border-radius:999px;cursor:pointer;touch-action:none;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.ml-cp-thumb{position:absolute;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.4),0 1px 3px rgba(0,0,0,.4);transform:translate(-50%,-50%);pointer-events:none}
.ml-cp-hue .ml-cp-thumb{top:50%}
.ml-cp-row{display:flex;gap:8px;align-items:center}
.ml-cp-preview{flex:none;width:28px;height:28px;border-radius:var(--ml-radius);border:1px solid var(--ml-border)}
.ml-cp-hex{flex:1;min-width:0;height:28px;padding:0 8px;font:inherit;font-variant-numeric:tabular-nums;color:var(--ml-text);background:var(--ml-lane);border:1px solid var(--ml-border);border-radius:var(--ml-radius);outline:none;user-select:text;-webkit-user-select:text}
.ml-cp-hex:focus{border-color:var(--ml-accent)}
.ml-cp-swatches{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}
.ml-cp-swatch{aspect-ratio:1;padding:0;border:0;border-radius:var(--ml-radius-sm);cursor:pointer}
@media (hover:hover){.ml-cp-swatch:hover{box-shadow:0 0 0 2px var(--ml-text)}}
.ml-h-main{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-around;gap:4px}
.ml-h-row{display:flex;align-items:center;gap:6px;min-width:0}
.ml-h-name{flex:1;min-width:0;font-weight:600;font-size:var(--ml-font-size-lg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ml-h-spacer{flex:1}
.ml-h-sub{flex:1;min-width:0;color:var(--ml-text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ml-tog{border:0;background:var(--ml-control);color:var(--ml-text-dim);font-weight:600;width:24px;height:24px;border-radius:var(--ml-radius-sm);cursor:pointer;padding:0;font-size:var(--ml-font-size-sm)}
@media (hover:hover){.ml-tog:hover{background:var(--ml-hover);color:var(--ml-text)}}
.ml-tog.ml-mute.ml-on{background:var(--ml-mute);color:#1a1a1a}
.ml-tog.ml-solo.ml-on{background:var(--ml-solo);color:#1a1a1a}
.ml-fader{--ml-fader-knob:12px;position:relative;flex:none;width:82px;height:24px;border-radius:var(--ml-radius-sm);background:var(--ml-control);overflow:hidden;cursor:ew-resize;font-variant-numeric:tabular-nums;touch-action:pan-y}
.ml-fader-fill{position:absolute;inset:0 auto 0 0;background:color-mix(in srgb,var(--ml-text) 14%,transparent)}
.ml-fader-label{position:relative;display:flex;align-items:center;justify-content:center;height:100%;font-size:var(--ml-font-size-sm);gap:3px}
.ml-fader-label i{font-style:normal;color:var(--ml-text-dim)}
/* pan knob (trackheader.ts): face, ±135° track, value arc in the track color, pointer */
.ml-pan{position:relative;flex:none;width:24px;height:24px;border-radius:50%;cursor:ns-resize;touch-action:none}
.ml-pan svg{display:block;width:100%;height:100%;overflow:visible}
.ml-knob-face{fill:var(--ml-control)}
.ml-knob-track{fill:none;stroke:color-mix(in srgb,var(--ml-text) 16%,transparent);stroke-width:2.5;stroke-linecap:round}
.ml-knob-value{fill:none;stroke-width:2.5;stroke-linecap:round}
.ml-knob-pointer{stroke:var(--ml-text);stroke-width:2;stroke-linecap:round}
.ml-pan.ml-centered .ml-knob-pointer{stroke:var(--ml-text-dim)}
@media (hover:hover){.ml-pan:hover .ml-knob-face{fill:var(--ml-hover)}}
/* held on the magnetic center while dragging: a snap guide in the accent color */
.ml-pan.ml-snap{box-shadow:0 0 0 1px var(--ml-accent)}
.ml-fader.ml-snap{box-shadow:0 0 0 1px var(--ml-accent)}
.ml-fader-metered.ml-snap,.ml-fader-knobbed.ml-snap{box-shadow:none}
.ml-fader-metered.ml-snap .ml-fader-knob,.ml-fader-knobbed.ml-snap .ml-fader-knob{box-shadow:0 0 0 1.5px var(--ml-accent)}
.ml-pan.ml-snap .ml-knob-pointer{stroke:var(--ml-accent)}
/* value bubble while dragging */
.ml-pan.ml-dragging::after{content:attr(data-value);position:absolute;right:calc(100% + 6px);top:50%;transform:translateY(-50%);padding:2px 6px;border-radius:var(--ml-radius-sm);background:var(--ml-tooltip);color:var(--ml-tooltip-text);font-size:var(--ml-font-size-sm);font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.25)}
/* header density by row height (trackheader.ts headerDensity): full / medium / compact / tiny */
.ml-medium .ml-header{padding-top:4px;padding-bottom:4px}
.ml-compact .ml-header{padding-top:2px;padding-bottom:2px}
.ml-medium .ml-fader,.ml-medium .ml-pan{display:none}
.ml-medium .ml-h-main:not(.ml-h-custom){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-content:center;column-gap:4px;row-gap:1px;line-height:1.2}
.ml-medium .ml-h-main:not(.ml-h-custom) .ml-h-row{display:contents}
.ml-medium .ml-h-main:not(.ml-h-custom) .ml-h-name{grid-row:1;grid-column:1}
.ml-medium .ml-h-main:not(.ml-h-custom) .ml-h-sub{grid-row:2;grid-column:1;font-size:var(--ml-font-size-sm)}
.ml-medium .ml-h-main:not(.ml-h-custom) .ml-mute{grid-row:1/3;grid-column:2;align-self:center}
.ml-medium .ml-h-main:not(.ml-h-custom) .ml-solo{grid-row:1/3;grid-column:3;align-self:center}
.ml-compact .ml-h-row.ml-h-ctrl,.ml-medium .ml-h-custom .ml-h-row.ml-h-ctrl{display:none}
.ml-compact .ml-h-main,.ml-medium .ml-h-custom{justify-content:center}
.ml-tiny .ml-header{padding-top:0;padding-bottom:0}
.ml-tiny .ml-tog{display:none}
.ml-tiny .ml-h-name{font-size:var(--ml-font-size-sm);font-weight:500}
.ml-tiny .ml-strip{margin:2px 0}
.ml-h-narrow .ml-fader,.ml-h-narrow .ml-pan{display:none}
/* narrow header (mixer hidden): name gets the full first line, instrument + M/S share the second */
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-content:space-around;column-gap:4px;row-gap:2px}
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom) .ml-h-row{display:contents}
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom) .ml-h-name{grid-column:1/-1}
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom) .ml-h-sub{grid-row:2;grid-column:1;align-self:center}
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom) .ml-mute{grid-row:2;grid-column:2}
.ml-h-narrow .ml-row:not(.ml-compact):not(.ml-medium) .ml-h-main:not(.ml-h-custom) .ml-solo{grid-row:2;grid-column:3}
/* level meter (meter.ts): channels side by side (vertical) or stacked (horizontal), clip mark at the loud end */
.ml-meter{display:flex;gap:1px;pointer-events:auto}
.ml-meter-chs{flex:1;display:flex;gap:1px;min-width:0;min-height:0}
.ml-meter-ch{position:relative;flex:1;background:var(--ml-control);border-radius:1px;overflow:hidden}
.ml-meter-fill{position:absolute;inset:0}
.ml-meter-hold{position:absolute;background:var(--ml-text);opacity:0}
.ml-meter-clip{flex:none;border-radius:1px;background:var(--ml-control);cursor:pointer}
.ml-meter-clip.ml-on{background:var(--ml-meter-high)}
.ml-meter-v{flex-direction:column}
.ml-meter-v .ml-meter-clip{height:3px}
.ml-meter-v .ml-meter-hold{left:0;right:0;height:1px;transform:translateY(1px)}
.ml-meter-h .ml-meter-chs{flex-direction:column}
.ml-meter-h .ml-meter-clip{order:1;width:3px}
.ml-meter-h .ml-meter-hold{top:0;bottom:0;width:1px;transform:translateX(-1px)}
.ml-meter-strip{flex:none;width:7px;align-self:stretch;margin:2px -4px 2px -2px}
.ml-meter-slot{display:none;flex:none;width:7px;margin:0 -4px 0 -2px}
.ml-root:has(.ml-meter-strip) .ml-meter-slot{display:block}
.ml-tiny .ml-meter-strip{margin-top:1px;margin-bottom:1px}
/* the knob fader (no meter) looks like meter "fader" without the meter: a knob marks the gain. The dB value shows in a
   bubble over the knob that follows it on hover / drag / focus with faderTooltip (ml-fader-tip; under it when the fader
   is in the top header row), so the knob and meter stay in sight while adjusting */
.ml-fader-metered,.ml-fader-knobbed{overflow:visible}
.ml-fader-metered .ml-fader-fill,.ml-fader-knobbed .ml-fader-fill{display:none}
.ml-fader-knobbed.ml-fader-filled .ml-fader-fill{display:block;width:calc(3px + var(--ml-fader-pos,0) * (100% - 6px - var(--ml-fader-knob)) + var(--ml-fader-knob) / 2);border-radius:var(--ml-radius-sm) 0 0 var(--ml-radius-sm)}
/* an upright rounded rect (width --ml-fader-knob), inset 3px on every side, also at either end; same corner radius as the
   fader and M / S (strictly concentric corners would be 1px: too sharp to read as rounded) */
.ml-fader-knob{position:absolute;top:3px;bottom:3px;left:calc(3px + var(--ml-fader-pos,0) * (100% - 6px - var(--ml-fader-knob)));width:var(--ml-fader-knob);border-radius:var(--ml-radius-sm);background:var(--ml-knob);box-shadow:0 0 0 1px var(--ml-border),0 1px 2px var(--ml-border);pointer-events:none}
.ml-fader-metered .ml-fader-label,.ml-fader-knobbed .ml-fader-label{position:absolute;z-index:2;left:calc(3px + var(--ml-fader-pos,0) * (100% - 6px - var(--ml-fader-knob)) + var(--ml-fader-knob) / 2);bottom:calc(100% + 4px);height:auto;transform:translateX(-50%);padding:2px 6px;border-radius:var(--ml-radius-sm);background:var(--ml-tooltip);color:var(--ml-tooltip-text);white-space:nowrap;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.25);opacity:0;visibility:hidden;transition:opacity .12s,visibility .12s}
.ml-fader-below .ml-fader-label{bottom:auto;top:calc(100% + 4px)}
.ml-fader-metered .ml-fader-label i,.ml-fader-knobbed .ml-fader-label i{color:inherit;opacity:.7}
.ml-fader-tip:hover .ml-fader-label,.ml-fader-tip:active .ml-fader-label,.ml-fader-tip:focus-visible .ml-fader-label{opacity:1;visibility:visible}
.ml-meter-fader{position:absolute;inset:0;border-radius:var(--ml-radius-sm);overflow:hidden;pointer-events:none;opacity:.85}
.ml-meter-fader .ml-meter-ch{background:transparent}
.ml-meter-fader .ml-meter-clip{position:absolute;top:0;right:0;bottom:0;z-index:1;width:3px;background:transparent;pointer-events:auto}
.ml-meter-fader .ml-meter-clip.ml-on{background:var(--ml-meter-high)}
.ml-meter-fader .ml-meter-hold{background:var(--ml-text-dim)}
.ml-meter-master{flex:none;width:96px;height:12px;margin:0 6px;align-self:center}
.ml-lane{position:relative;flex:1;min-width:0;cursor:default}
.ml-lane canvas{position:absolute;inset:0;display:block}
.ml-playhead-clip{position:absolute;top:0;bottom:0;right:0;overflow:hidden;pointer-events:none;z-index:5}
.ml-hresize{position:absolute;top:0;bottom:0;width:7px;margin-left:-4px;cursor:col-resize;z-index:6;touch-action:none}
.ml-hresize::after{content:"";position:absolute;top:0;bottom:0;left:3px;width:1px;background:var(--ml-accent);opacity:0;transition:opacity .15s}
.ml-hresize:hover::after,.ml-hresize.ml-dragging::after{opacity:.8}
.ml-hresize.ml-hresize-edge{margin-left:0;width:6px}
.ml-hresize.ml-hresize-edge::after{left:0;width:2px}
.ml-vresize{position:absolute;left:0;right:0;top:0;height:7px;margin-top:-4px;cursor:row-resize;z-index:7;touch-action:none}
.ml-vresize::after{content:"";position:absolute;left:0;right:0;top:3px;height:1px;background:var(--ml-accent);opacity:0;transition:opacity .15s}
.ml-vresize:hover::after,.ml-vresize.ml-dragging::after{opacity:.8}
.ml-pr-close{position:absolute;top:2px;right:4px;height:30px;z-index:6;background:var(--ml-panel);opacity:1;color:var(--ml-text-dim)}
.ml-pr-close:hover{background:linear-gradient(var(--ml-hover),var(--ml-hover)) var(--ml-panel);color:var(--ml-text)}
.ml-playhead{position:absolute;top:0;bottom:0;width:1px;background:var(--ml-playhead);will-change:transform;box-shadow:0 0 0 .5px rgba(0,0,0,.25)}
.ml-playhead::before{content:"";position:absolute;top:0;left:-5px;border:5.5px solid transparent;border-top:7px solid var(--ml-playhead)}
.ml-empty-header{cursor:default;align-items:center;justify-content:center}
.ml-empty-header-text{color:var(--ml-text-dim);font-size:var(--ml-font-size-sm);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ml-empty{flex:1;display:flex;align-items:center;justify-content:center;padding:0 16px;text-align:center;color:var(--ml-text-dim)}

/* ---------- piano roll ---------- */
.ml-pr{position:relative;display:flex;flex-direction:column;background:var(--ml-lane)}
.ml-pr-top{display:flex;flex:none;border-bottom:1px solid var(--ml-border);background:var(--ml-panel)}
.ml-pr-body{position:relative;display:flex;flex:none;overflow:hidden}
.ml-pr-keys{flex:none;position:relative;cursor:pointer;border-right:1px solid var(--ml-border)}
.ml-pr-grid{position:relative;flex:1;min-width:0}
.ml-pr-grid canvas,.ml-pr-keys canvas{position:absolute;left:0;top:0;display:block}
.ml-pr-sidebar{flex:none;overflow-y:auto;overflow-x:hidden;background:var(--ml-panel);border-right:1px solid var(--ml-border);scrollbar-width:thin}
.ml-pr-sidebar .ml-header{flex:1;border-right:0}
.ml-pr-sb-corner{color:var(--ml-text-dim)}
.ml-pr-sb-empty{padding:16px 8px}
.ml-fall{position:relative;display:flex;flex-direction:column;background:var(--ml-lane)}
.ml-fall-body{position:relative;display:flex;flex-direction:column;flex:none;overflow:hidden}
.ml-fall-area,.ml-fall-keys{position:relative;flex:none}
.ml-fall-keys{cursor:pointer}
.ml-fall-area canvas,.ml-fall-keys canvas{position:absolute;left:0;top:0;display:block}
.ml-legend{display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;border-top:1px solid var(--ml-border);background:var(--ml-panel)}
.ml-chip{display:inline-flex;align-items:center;gap:7px;padding:4px 9px 4px 7px;border-radius:999px;background:var(--ml-control);cursor:pointer;border:1px solid transparent;font-size:var(--ml-font-size-sm);transition:opacity .12s,background-color .2s}
.ml-chip i{width:10px;height:10px;border-radius:50%;display:block}
.ml-chip.ml-off{opacity:.4}
.ml-chip.ml-soloed{border-color:var(--ml-solo)}
.ml-chip.ml-hot{background:color-mix(in srgb,var(--ml-accent) 22%,transparent)}
.ml-tooltip{position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;box-sizing:border-box;background:var(--ml-tooltip,rgba(10,10,10,.92));color:var(--ml-tooltip-text,#eee);padding:6px 8px;border-radius:var(--ml-radius);font-size:var(--ml-font-size-sm);line-height:1.45;white-space:nowrap;border:1px solid var(--ml-border,rgba(255,255,255,.08));box-shadow:0 4px 14px rgba(0,0,0,.3)}
.ml-tooltip b{font-weight:600}
.ml-btn-tip{display:flex;align-items:center;gap:8px;padding:4px 8px;line-height:16px}
.ml-btn-tip kbd{display:block;padding:1px 5px;border-radius:var(--ml-radius-sm);border:1px solid currentColor;font:inherit;line-height:14px;opacity:.75}

/* ---------- touch (coarse pointer): bigger targets ---------- */
@media (pointer:coarse){
.ml-btn{height:36px;min-width:36px}
.ml-transport{height:48px;gap:2px;padding:0 6px}
.ml-tog{width:30px;height:28px}
.ml-fader{height:28px;--ml-fader-knob:14px}
.ml-pan{width:28px;height:28px}
.ml-chip{padding:7px 12px 7px 9px}
.ml-chip i{width:12px;height:12px}
.ml-menu-item{padding:10px 12px}
.ml-hresize{width:20px;margin-left:-10px}
.ml-hresize::after{left:10px}
.ml-hresize.ml-hresize-edge{margin-left:0;width:14px}
.ml-hresize.ml-hresize-edge::after{left:0}
.ml-vresize{height:20px;margin-top:-10px}
.ml-vresize::after{top:10px}
.ml-strip.ml-pickable::after{inset:0 -10px}
.ml-cp-hue{height:20px}
.ml-cp-thumb{width:20px;height:20px}
}
`;

let injected = false;
let disabled = false;
/**
 * Inject the stylesheet once (idempotent). Call `injectStyles(false)` before creating any view to opt out
 * globally and ship your own CSS (see {@link STYLESHEET}).
 */
export function injectStyles(enabled = true): void {
  if (!enabled) disabled = true;
  if (disabled || injected || typeof document === "undefined") return;
  injected = true;
  const style = document.createElement("style");
  style.setAttribute("data-midilane", "");
  style.textContent = CSS;
  document.head.prepend(style);
}

/** The raw stylesheet, if you prefer to bundle it yourself. */
export const STYLESHEET = CSS;
