import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import {
  canPromptInstall,
  isAppleMobile,
  isInstalled,
  promptInstall,
  subscribeInstallPrompt,
} from '../../lib/installPrompt.js';

/** "Install SocialHub": put it on the phone's home screen (or the computer's app list). */
export function InstallAppCard() {
  const [ready, setReady] = useState(canPromptInstall);
  const installed = isInstalled();
  const apple = isAppleMobile();
  useEffect(() => subscribeInstallPrompt(() => setReady(canPromptInstall())), []);

  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') toast.success('SocialHub is installed');
  };

  return (
    <Card aria-labelledby="install-app">
      <CardHeader
        icon={Smartphone}
        titleId="install-app"
        title="SocialHub on your phone"
        description="Add it to your home screen: its own icon, full screen, one tap away."
      />
      <div className="mt-4 space-y-2 border-t border-slate-100 px-5 py-4 text-sm sm:px-6 dark:border-white/5">
        {installed ? (
          <p className="text-muted">You are using the installed app.</p>
        ) : ready ? (
          <Button onClick={install}>
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            Install SocialHub
          </Button>
        ) : apple ? (
          <ol className="list-decimal space-y-1 pl-5 text-slate-700 dark:text-slate-200">
            <li>Open SocialHub in Safari.</li>
            <li>
              Tap the <span className="font-medium">Share</span> button (the square with an arrow).
            </li>
            <li>
              Choose <span className="font-medium">Add to Home Screen</span>, then{' '}
              <span className="font-medium">Add</span>.
            </li>
          </ol>
        ) : (
          <p className="text-muted">
            Open SocialHub on your phone in Chrome, then tap the menu (⋮) and choose{' '}
            <span className="font-medium">Install app</span> or{' '}
            <span className="font-medium">Add to Home screen</span>. On a computer, use the install
            icon at the end of Chrome&apos;s address bar.
          </p>
        )}
      </div>
    </Card>
  );
}
