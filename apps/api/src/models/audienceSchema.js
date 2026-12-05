import mongoose from 'mongoose';
import { AUDIENCE_MODES } from '@socialhub/shared';

/**
 * Audience location of a post (Facebook Pages only), as `audienceSchema` in @socialhub/shared
 * checked it. Regions and cities keep the name Meta's search gave, for showing only; Meta is
 * sent their keys.
 */
const place = new mongoose.Schema(
  {
    key: { type: String, required: true },
    name: { type: String, required: true },
    detail: { type: String, default: '' },
  },
  { _id: false },
);

export const audienceSubschema = new mongoose.Schema(
  {
    mode: { type: String, enum: Object.values(AUDIENCE_MODES), required: true },
    countries: { type: [String], default: [] },
    regions: { type: [place], default: [] },
    cities: { type: [place], default: [] },
  },
  { _id: false },
);

/** A plain copy of a stored audience, or null. */
export function audienceOf(doc) {
  if (!doc) return null;
  const a = doc.toObject?.() ?? doc;
  const places = (list) =>
    (list ?? []).map((p) => ({ key: p.key, name: p.name, detail: p.detail ?? '' }));
  const out = {
    mode: a.mode,
    countries: [...(a.countries ?? [])],
    regions: places(a.regions),
    cities: places(a.cities),
  };
  return out.countries.length + out.regions.length + out.cities.length ? out : null;
}
