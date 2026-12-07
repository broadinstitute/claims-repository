/**
 * The OpenDORE mark, redrawn from the owner's drawing (public/brand/opendore.png): an open door, its panel swung
 * towards the viewer with a slanted top and bottom and a round knob, and through the doorway on the right a database
 * cylinder with stacked bands. Everything is drawn in the current text colour, so the mark follows light and dark
 * mode. The coordinates are the drawing's own, cropped to the mark. `src/app/icon.svg` is the same drawing (the tab
 * icon).
 */
export function Logo({ className = "size-7", title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 460 460" fill="none" className={className} role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true} aria-label={title}>
      {title && <title>{title}</title>}
      <g stroke="currentColor">
        {/* The door panel, its top and bottom slanting out towards the viewer. */}
        <path d="M51 47L257 15.5V443.5L51 420z" strokeWidth="12" strokeLinejoin="round" />
        {/* The doorway: lintel, far post and sill. */}
        <path d="M257 15.5H409.5V443.5H257" strokeWidth="11" strokeLinejoin="round" />
        {/* The database: the near half of a cylinder, with three bands. */}
        <path d="M266 106.5A93.5 43.5 0 0 1 386.5 148A93.5 43.5 0 0 1 266 189.5M386.5 215A93.5 43.5 0 0 1 266 256.5M386.5 282A93.5 43.5 0 0 1 266 323.5M386.5 349A93.5 43.5 0 0 1 266 390.5M386.5 148V349" strokeWidth="19" />
        {/* The door's open edge, drawn last so it covers the ends of the bands. */}
        <path d="M257 10V449" strokeWidth="19" />
      </g>
      {/* The knob. */}
      <circle cx="209.5" cy="231" r="22.5" fill="currentColor" />
    </svg>
  );
}
