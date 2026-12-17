/**
 * Signature Gouttières with the server: the gutter form is the quote's Obligations (PUT /quotes/:id/obligations). The
 * « Quantités » list and the « Bon de travail » are computed from the local `GutterForm`, so it is rebuilt from the
 * server's form each time that changes (never typed into directly).
 */
import type { GutterObligations, GutterSide, RoofType } from '../../../api/types'
import type { GutterFace, GutterForm } from '../../../data/quote-builder'

const SIDE_FR: Record<GutterSide['side'], string> = { front: 'Avant', back: 'Arrière', left: 'Gauche', right: 'Droite', other: 'Autre' }
const ROOF_FR: Record<RoofType, string> = { shingles: 'Bardeaux', metal: 'Tôle', membrane: 'Membrane' }
const num = (v: unknown) => Number(v) || 0
/** « 2 », « 2 étages », « 3 échelles de 28 pi » → the first whole number. */
const firstInt = (v: string | null | undefined) => {
  const m = /\d+/.exec(v ?? '')
  return m ? Number(m[0]) : undefined
}

export function gutterFormFromServer(o: GutterObligations, prev: GutterForm): GutterForm {
  const sides = o.lengths_by_side ?? []
  const faces: GutterFace[] = sides.length
    ? sides.map((s, i) => {
        const count = s.downspout_count ?? 0
        const feet = num(s.downspout_ft)
        return {
          id: `srv-${i}`,
          label: s.label?.trim() ? (s.side === 'other' ? s.label.trim() : `${SIDE_FR[s.side]} · ${s.label.trim()}`) : SIDE_FR[s.side],
          gutter: num(s.gutter_ft),
          downspouts: count,
          downLen: count ? Math.round((feet / count) * 10) / 10 : 0,
          downFeet: feet,
        }
      })
    : // No sides: one line with the form's totals.
      num(o.gutter_length_ft) || num(o.downspout_length_ft) || o.downspout_count
      ? [
          {
            id: 'srv-total',
            label: 'Total',
            gutter: num(o.gutter_length_ft),
            downspouts: o.downspout_count ?? 0,
            downLen: o.downspout_count ? Math.round((num(o.downspout_length_ft) / o.downspout_count) * 10) / 10 : 0,
            downFeet: num(o.downspout_length_ft),
          },
        ]
      : []
  return {
    ...prev,
    size: o.gutter_size_in === 6 ? 6 : o.gutter_size_in === 5 ? 5 : prev.size,
    material: o.material === 'steel' ? 'Acier' : o.material === 'aluminum' ? 'Aluminium' : prev.material,
    color: o.gutter_color?.trim() || prev.color,
    downspoutColor: o.downspout_color?.trim() && o.downspout_color.trim() !== o.gutter_color?.trim() ? o.downspout_color.trim() : undefined,
    storeys: firstInt(o.storeys) ?? prev.storeys,
    roof: o.roof_type ? ROOF_FR[o.roof_type] : '—',
    ladders: firstInt(o.ladders) ?? 0,
    removal: !!o.remove_existing,
    faces,
    note: o.note ?? '',
  }
}
