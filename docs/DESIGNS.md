# Ready-made designs: Property poster

**Design a picture** (composer, photos section) makes post pictures in the browser. The six
general designs (offer, new, event, hiring, notice, thank-you) are described in
[AI_PROVIDERS.md](AI_PROVIDERS.md), under "Ready-made designs". This file covers the seventh
design, **Property poster** (added 2026-12-11).

## What it is

It is a real-estate advert in the style of a builder's brochure, drawn on one of the post's
photos (for example an AI picture of the villa made with **Create image with AI**). It has:

- **Crest** (top left): a dark banner with the brand kit's logo in a white circle, the project
  name and a short line under it.
- **RERA box** (top right): "RERA Registration No." and the number. It is left out when the
  number is empty.
- **Headline**: two lines in an italic serif. The second line is in the accent colour. Under it
  is a spaced line such as PREMIUM VILLA TOWNSHIP.
- **Key facts**: up to three, such as "Plot size / 30 ft × 40 ft". The icon follows the words
  (`factIcon`): a house, arrows for a plot size, layers for a built-up area, otherwise a star.
- **Amenities**: a panel with up to seven, each with a tick.
- **Seal**: a gold rosette with ribbons, such as "Limited villas available".
- **Selling points**: up to three, on a white band. The icon follows the words
  (`benefitIcon`): % for a loan, ₹ for a payment plan, a shield for a registration.
- **Footer**: a dark band with "Marketed by", the phone number in a gold pill and the address.
  Under them is a spaced call to action such as BOOK YOUR SITE VISIT TODAY!

Any part without text is left out, and the layout closes up around it (`propertyLayout`
returns `null` for that part). It comes in square (1080 × 1080) or 4:5 (1080 × 1350); the extra
height of 4:5 goes to the photo. Without a photo it is drawn on a soft cream gradient, and the
dialog suggests adding a photo first.

The poster uses two colours: **Main colour** (crest and footer) and **Accent colour** (borders,
icons, seal, second headline line). They default to the first and second brand kit colours.
Without brand colours they default to navy #0A1F3A and gold #D4A03C.

## No AI writes on it

Every word and number is exactly what the person typed: image models misspell text, and a
wrong phone number or RERA number on a property advert would do real harm. The example text
for a new workspace never contains a phone number, an address, a RERA number or a company
name. The dialog warns that example text must be changed.

## Saved details

The words are saved once per workspace, so the next poster is ready without typing them again.

- **Stored as** `Workspace.propertyPoster`, validated by `propertyPosterSchema`
  (`packages/shared/src/schemas.js`, limits in `PROPERTY_POSTER_LIMITS`). Each part is a trimmed
  single line. Empty facts and lines are dropped, and unknown parts are refused.
- **Saved through** `PATCH /workspaces/:id { propertyPoster }` (owners and admins,
  `workspace:update`). The change is recorded in the activity log ("updated the workspace
  property poster details").
- **In the dialog:** **Remember these details for the next poster** is shown to owners and
  admins. It is ticked by default and saves when **Add to post** is pressed, but only when the
  details changed. If saving fails, the picture is still added. Editors can use and change the
  details for their poster but cannot save them.
- **Not sent anywhere:** the details are drawn in the browser only and never sent to an AI
  provider.

## Code

- `apps/web/src/features/designs/propertyPoster.js`: the form maths (`formOfDetails`,
  `detailsOfForm`), `propertyLayout` (pure, unit-tested), and `propertyPosterBlob` (canvas
  drawing).
- `apps/web/src/features/designs/PropertyPosterFields.jsx`: the form.
- `apps/web/src/features/designs/DesignPostButton.jsx`: the seventh card in **Design a
  picture**, the colours, the logo checkbox and the saving.
- Tests: `propertyPoster.test.jsx` (layout: everything inside the picture, no overlaps, all
  amenities fit; dialog: saved details, saving only on change, editors), `schemas.test.js`, and
  `apps/api/test/workspace.propertyPoster.test.js`.
- **Checked in real Chrome 2026-12-11** (throwaway Vite harness in the session scratchpad): the
  square, 4:5 and no-photo versions draw correctly, including × and – characters.
