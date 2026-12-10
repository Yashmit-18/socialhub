import { Mail } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../lib/api.js';

const OPTIONS = [
  {
    key: 'reviews',
    label: 'Reviews',
    hint: 'When a post is sent for your review, and when yours is approved or needs changes.',
  },
  {
    key: 'comments',
    label: 'Comments',
    hint: 'When a teammate comments on a post you wrote, reviewed or commented on.',
  },
  {
    key: 'failures',
    label: 'Failed posts',
    hint: 'When a real post of yours could not be posted, or was held back because it would have been too late.',
  },
];

/** Which notification emails the person gets. The bell in the app shows everything anyway. */
export function EmailNotificationsCard() {
  const { user, updateUser } = useAuth();
  const [saving, setSaving] = useState(null);
  const prefs = { reviews: true, comments: true, failures: true, ...user.emailNotifications };

  const change = async (key, on) => {
    setSaving(key);
    try {
      const { user: updated } = await api.patch('/users/me/email-preferences', { [key]: on });
      updateUser(updated);
      toast.success(on ? 'You will get these emails' : 'These emails are off');
    } catch (err) {
      toast.error('The setting was not changed', { description: err?.message });
    } finally {
      setSaving(null);
    }
  };

  return (
    <Card aria-labelledby="email-notifications">
      <CardHeader
        icon={Mail}
        titleId="email-notifications"
        title="Email notifications"
        description={`Sent to ${user.email}. The bell in the app always shows everything.`}
      />
      <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-white/5 dark:border-white/5">
        {OPTIONS.map((option) => (
          <li key={option.key} className="px-5 py-4 sm:px-6">
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="checkbox mt-0.5 h-4 w-4 shrink-0"
                checked={prefs[option.key] !== false}
                disabled={saving !== null}
                onChange={(e) => change(option.key, e.target.checked)}
              />
              <span className="min-w-0">
                <span className="block font-medium text-slate-900 dark:text-white">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-muted">{option.hint}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Card>
  );
}
