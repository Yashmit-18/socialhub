// "WhatsApp enquiry link" details saved on the workspace (PATCH /workspaces/:id { whatsapp }).
import { describe, expect, it } from 'vitest';
import { ActivityLog } from '../src/models/index.js';
import { as, seedTeam } from './helpers.js';

const DETAILS = {
  number: '+91 98290 12345',
  message: 'Hi, I saw your post and would like to book a site visit.',
  label: 'Book your site visit on WhatsApp',
};

describe('WhatsApp enquiry link details', () => {
  it('owners and admins save them for the whole workspace; editors cannot', async () => {
    const team = await seedTeam();
    const url = `/api/v1/workspaces/${team.workspace.id}`;
    await as(team.owner.token)
      .patch(url)
      .send({ brandKit: { description: 'Villas in Kota' } });

    const res = await as(team.owner.token).patch(url).send({ whatsapp: DETAILS });
    expect(res.status).toBe(200);
    expect(res.body.workspace.whatsapp).toEqual(DETAILS);
    // The brand kit is not touched.
    expect(res.body.workspace.brandKit.description).toBe('Villas in Kota');
    // Every member sees them, so anyone writing a post can add the link.
    const read = await as(team.editor.token).get(url);
    expect(read.body.workspace.whatsapp).toEqual(DETAILS);

    const logged = await ActivityLog.findOne({
      workspace: team.workspace.id,
      'metadata.after.whatsapp': { $exists: true },
    });
    expect(logged?.metadata.after.whatsapp.number).toBe('+91 98290 12345');

    // An admin may change them; the label is made one line and the number kept as written.
    const admin = await as(team.admin.token)
      .patch(url)
      .send({
        whatsapp: { number: '0091 98290-12345', message: '  Hello!  ', label: ' Chat\n now ' },
      });
    expect(admin.status).toBe(200);
    expect(admin.body.workspace.whatsapp).toEqual({
      number: '0091 98290-12345',
      message: 'Hello!',
      label: 'Chat now',
    });

    // Emptied: no link any more.
    const cleared = await as(team.owner.token)
      .patch(url)
      .send({ whatsapp: { number: '', message: '', label: '' } });
    expect(cleared.body.workspace.whatsapp).toEqual({ number: '', message: '', label: '' });

    const editor = await as(team.editor.token).patch(url).send({ whatsapp: DETAILS });
    expect(editor.status).toBe(403);
  });

  it('refuses a number without its country code, unknown parts and text over its limit', async () => {
    const team = await seedTeam();
    const url = `/api/v1/workspaces/${team.workspace.id}`;
    for (const number of ['98290 12345', '+91 98290 1234x', '+12', '+91 98290 12345 678 90']) {
      const res = await as(team.owner.token)
        .patch(url)
        .send({ whatsapp: { ...DETAILS, number } });
      expect(res.status, number).toBe(422);
    }
    const unknown = await as(team.owner.token)
      .patch(url)
      .send({ whatsapp: { ...DETAILS, email: 'sales@example.com' } });
    expect(unknown.status).toBe(422);
    const long = await as(team.owner.token)
      .patch(url)
      .send({ whatsapp: { ...DETAILS, message: 'a'.repeat(301) } });
    expect(long.status).toBe(422);
    const ws = await as(team.owner.token).get(url);
    expect(ws.body.workspace.whatsapp).toBeUndefined();
  });
});
