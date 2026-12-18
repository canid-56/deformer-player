import { STEM_ICON_DATA } from "../stemIconData";

/** Instrument icon for a stem id (falls back to musical notes for unknown names). */
export function StemIcon({ id, size = 22 }: { id: string; size?: number }) {
  const icon = STEM_ICON_DATA[id] ?? STEM_ICON_DATA.other;
  return (
    <svg viewBox={`0 0 ${icon.w} ${icon.h}`} width={size} height={size} fill="currentColor"
         aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon.body }} />
  );
}
