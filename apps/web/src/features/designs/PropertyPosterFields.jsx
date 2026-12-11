import { PROPERTY_POSTER_LIMITS as LIMITS } from '@socialhub/shared';
import { Input, Textarea } from '../../components/ui/Field.jsx';
import { PROPERTY_TEXT_LIMITS, extraLines } from './propertyPoster.js';

function Group({ title, children }) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
      <legend className="px-1 text-sm font-medium text-slate-900 dark:text-white">{title}</legend>
      {children}
    </fieldset>
  );
}

/** "Up to N, one per line", with a warning when there are more lines than are shown. */
function listHint(text, max) {
  const extra = extraLines(text, max);
  return extra
    ? `Only the first ${max} are shown: remove ${extra} line${extra === 1 ? '' : 's'}.`
    : `One per line, up to ${max}.`;
}

/**
 * The words of a "Property poster": headline, project, key facts, amenities, seal, selling
 * points and contact details. `form` is formOfDetails(...) and `onChange(patch)` merges a change.
 */
export function PropertyPosterFields({ form, onChange, disabled }) {
  const text = (name, label, hint) => (
    <Input
      label={label}
      hint={hint}
      maxLength={PROPERTY_TEXT_LIMITS[name]}
      value={form[name]}
      disabled={disabled}
      onChange={(e) => onChange({ [name]: e.target.value })}
    />
  );
  const setFact = (index, part) => (e) =>
    onChange({
      facts: form.facts.map((fact, i) =>
        i === index ? { ...fact, [part]: e.target.value } : fact,
      ),
    });

  return (
    <div className="space-y-4">
      <Group title="Headline">
        {text('headline', 'First line')}
        {text('headlineAccent', 'Second line', 'Shown in the accent colour.')}
        {text('tagline', 'Line under the headline', 'Such as PREMIUM VILLA TOWNSHIP.')}
      </Group>

      <Group title="Project">
        <div className="grid gap-3 sm:grid-cols-2">
          {text('projectName', 'Project name')}
          {text('projectTagline', 'Line under the name')}
        </div>
        {text(
          'registration',
          'RERA registration number',
          'Leave it empty if the project has none: the box is then left out.',
        )}
      </Group>

      <Group title="Key facts">
        {form.facts.map((fact, i) => (
          <div key={i} className="grid grid-cols-2 gap-3">
            <Input
              aria-label={`Fact ${i + 1} name`}
              placeholder={i === 0 ? 'Such as Plot size' : ''}
              maxLength={LIMITS.FACT_MAX}
              value={fact.label}
              disabled={disabled}
              onChange={setFact(i, 'label')}
            />
            <Input
              aria-label={`Fact ${i + 1} value`}
              placeholder={i === 0 ? 'Such as 30 ft × 40 ft' : ''}
              maxLength={LIMITS.FACT_MAX}
              value={fact.value}
              disabled={disabled}
              onChange={setFact(i, 'value')}
            />
          </div>
        ))}
        <p className="text-xs text-muted">Up to three. The icons follow the words you use.</p>
      </Group>

      <Group title="Amenities and offer">
        {text('amenitiesTitle', 'Amenities title')}
        <Textarea
          label="Amenities"
          rows={4}
          value={form.amenities}
          disabled={disabled}
          hint={listHint(form.amenities, LIMITS.AMENITIES_MAX)}
          onChange={(e) => onChange({ amenities: e.target.value })}
        />
        {text('badge', 'Round seal', 'Such as Limited villas available.')}
        <Textarea
          label="Selling points"
          rows={3}
          value={form.benefits}
          disabled={disabled}
          hint={listHint(form.benefits, LIMITS.BENEFITS_MAX)}
          onChange={(e) => onChange({ benefits: e.target.value })}
        />
      </Group>

      <Group title="Contact">
        <div className="grid gap-3 sm:grid-cols-2">
          {text('marketedBy', 'Marketed by')}
          {text('phone', 'Phone')}
        </div>
        {text('address', 'Address')}
        {text('cta', 'Bottom line', 'Such as Book your site visit today!')}
      </Group>
    </div>
  );
}
