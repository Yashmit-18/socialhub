// "Property poster" details saved on the workspace (PATCH /workspaces/:id { propertyPoster }).
import { describe, expect, it } from 'vitest';
import { ActivityLog } from '../src/models/index.js';
import { as, seedTeam } from './helpers.js';

const DETAILS = {
  headline: 'More than a Home,',
  headlineAccent: 'A Luxury Villa Lifestyle',
  tagline: 'Premium villa township',
  projectName: 'Royal Prime',
  projectTagline: 'Luxury 3 BHK villas',
  registration: 'RAJ/P/2026/5141',
  facts: [
    { label: 'Luxury Villas', value: '3 BHK' },
    { label: 'Plot Size', value: '30 ft × 40 ft' },
  ],
  amenitiesTitle: 'Premium Amenities',
  amenities: ['Gated Community', 'Open Gym', 'Temple'],
  badge: 'Limited Villas Available',
  benefits: ['Easy & Flexible Payment Plan'],
  marketedBy: 'Example Marketing Pvt Ltd',
  phone: '+91 90000 00000',
  address: 'Near the Ring Road, Kota, Rajasthan',
  cta: 'Book your site visit today!',
};

describe('property poster details', () => {
  it('owners and admins save them for the whole workspace; editors cannot', async () => {
    const team = await seedTeam();
    const url = `/api/v1/workspaces/${team.workspace.id}`;
    const brandKit = { description: 'Villas in Kota', colors: ['#0a1f3a'] };
    await as(team.owner.token).patch(url).send({ brandKit });

    const res = await as(team.owner.token).patch(url).send({ propertyPoster: DETAILS });
    expect(res.status).toBe(200);
    expect(res.body.workspace.propertyPoster).toEqual(DETAILS);
    // The brand kit is not touched.
    expect(res.body.workspace.brandKit).toMatchObject({
      description: 'Villas in Kota',
      colors: ['#0A1F3A'],
    });
    const read = await as(team.editor.token).get(url);
    expect(read.body.workspace.propertyPoster).toEqual(DETAILS);

    const logged = await ActivityLog.findOne({
      workspace: team.workspace.id,
      'metadata.after.propertyPoster': { $exists: true },
    });
    expect(logged?.metadata.after.propertyPoster.phone).toBe('+91 90000 00000');

    // An admin may change them; empty facts and lines are left out.
    const admin = await as(team.admin.token)
      .patch(url)
      .send({
        propertyPoster: {
          ...DETAILS,
          facts: [{ label: '', value: '' }, ...DETAILS.facts],
          amenities: ['', 'Open Gym'],
        },
      });
    expect(admin.status).toBe(200);
    expect(admin.body.workspace.propertyPoster.facts).toEqual(DETAILS.facts);
    expect(admin.body.workspace.propertyPoster.amenities).toEqual(['Open Gym']);

    const editor = await as(team.editor.token).patch(url).send({ propertyPoster: DETAILS });
    expect(editor.status).toBe(403);
  });

  it('refuses unknown parts and text over its limit', async () => {
    const team = await seedTeam();
    const url = `/api/v1/workspaces/${team.workspace.id}`;
    const unknown = await as(team.owner.token)
      .patch(url)
      .send({ propertyPoster: { ...DETAILS, price: '₹50 lakh' } });
    expect(unknown.status).toBe(422);
    const long = await as(team.owner.token)
      .patch(url)
      .send({ propertyPoster: { ...DETAILS, phone: '9'.repeat(25) } });
    expect(long.status).toBe(422);
    const ws = await as(team.owner.token).get(url);
    expect(ws.body.workspace.propertyPoster).toBeUndefined();
  });
});
