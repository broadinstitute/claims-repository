/**
 * The OpenDORE mark, redrawn from the owner's drawing (public/brand/opendore.png): a door frame with a slanted top,
 * the door swung open to the left with a round knob, a database cylinder with stacked bands showing in the gap on the
 * right, and a floor line. Everything is drawn in the current text colour, so the mark follows light and dark mode.
 * The coordinates are the drawing's own, cropped to the mark. `src/app/icon.svg` is the same drawing (the tab icon).
 */
export function Logo({ className = "size-7", title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 533 533" fill="none" className={className} role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true} aria-label={title}>
      {title && <title>{title}</title>}
      <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {/* The frame: the left post, the door's slanted top, the lintel and the right post. */}
        <path d="M69.5 483V88.9Q69.5 72.9 85 70.6L338 38H446Q463.5 38 463.5 55.5V483" strokeWidth="39" />
        {/* The door's closing edge, against which the database shows. */}
        <path d="M343.5 38V483" strokeWidth="25" strokeLinecap="butt" />
        {/* The database: the near half of a cylinder, with three bands. */}
        <path d="M352 150A72 37 0 0 1 424 187A72 37 0 0 1 352 224M424 254A72 37 0 0 1 352 291M424 321A72 37 0 0 1 352 358M424 387A72 37 0 0 1 352 424M424 187V387" strokeWidth="21" />
        {/* The floor. */}
        <path d="M24 495H509" strokeWidth="38" />
      </g>
      {/* The door's bottom edge, rising towards the hinge, and the knob. */}
      <path d="M69.5 448.8L343.5 479.4V495H69.5z" fill="currentColor" />
      <circle cx="284.5" cy="268.5" r="22.5" fill="currentColor" />
    </svg>
  );
}
