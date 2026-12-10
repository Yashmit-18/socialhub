import { PERMISSIONS, isPlatformAdmin } from '@socialhub/shared';
import {
  Activity,
  BarChart3,
  CalendarClock,
  ClipboardList,
  FileText,
  Images,
  LayoutDashboard,
  Megaphone,
  Palette,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  SquarePen,
  Users,
} from 'lucide-react';
import { GRADIENT_TONES } from '../ui/tones.js';

// Every page shares the brand blue, so colour says "SocialHub", not "which page"; the
// settings pages and the operator console are neutral.
const BRAND = { tone: GRADIENT_TONES.brand, soft: 'brand' };
const NEUTRAL = { tone: GRADIENT_TONES.neutral, soft: 'neutral' };

/**
 * The workspace's pages, grouped as the sidebar shows them: the everyday pages first, then
 * the workspace's own settings. Pages a role cannot use are left out. `hint` is the short
 * description the command palette shows and searches; `badge` names a live count the sidebar
 * shows next to the page; `tone` is the icon tile next to its title (gradient classes) and `soft`
 * the matching quiet chip (a key of SOFT_TONES) that its cards' icons use.
 */
export function navSections(slug, can) {
  const base = `/w/${slug}`;
  return [
    {
      id: 'main',
      label: null,
      items: [
        {
          to: base,
          label: 'Overview',
          icon: LayoutDashboard,
          ...BRAND,
          end: true,
          hint: 'Your workspace at a glance',
        },
        can(PERMISSIONS.CONTENT_CREATE) && {
          to: `${base}/compose`,
          label: 'Create post',
          icon: SquarePen,
          ...BRAND,
          hint: 'Write once, preview for Facebook and Instagram, publish',
        },
        can(PERMISSIONS.CONTENT_READ) && {
          to: `${base}/publishing`,
          label: 'Posts',
          icon: Send,
          ...BRAND,
          hint: 'Published, scheduled and failed posts',
        },
        can(PERMISSIONS.CONTENT_READ) && {
          to: `${base}/media`,
          label: 'Media library',
          icon: Images,
          ...BRAND,
          hint: 'All your pictures and videos, uploaded or made with AI',
        },
        can(PERMISSIONS.CONTENT_READ) && {
          to: `${base}/groups`,
          label: 'Group sharing',
          icon: Megaphone,
          ...BRAND,
          badge: 'groupTasks',
          hint: 'Share your posts in the Facebook Groups your Pages are in',
        },
        {
          to: `${base}/accounts`,
          label: 'Social accounts',
          icon: Share2,
          ...BRAND,
          hint: 'Facebook Pages, Instagram accounts and logins',
        },
        can(PERMISSIONS.ANALYTICS_READ) && {
          to: `${base}/analytics`,
          label: 'Analytics',
          icon: BarChart3,
          ...BRAND,
          hint: 'Account, post and publishing performance',
        },
        can(PERMISSIONS.ANALYTICS_READ) && {
          to: `${base}/report`,
          label: 'Monthly report',
          icon: FileText,
          ...BRAND,
          hint: 'A month of posts on one page, to print or send to a client',
        },
      ].filter(Boolean),
    },
    {
      id: 'brand',
      label: 'Brand',
      items: [
        {
          to: `${base}/brand`,
          label: 'Brand kit',
          icon: Palette,
          ...BRAND,
          hint: 'Signature look, logo, colours and voice for AI images and texts',
        },
        can(PERMISSIONS.CONTENT_READ) && {
          to: `${base}/schedule`,
          label: 'Posting schedule',
          icon: CalendarClock,
          ...BRAND,
          hint: 'Your usual weekly posting times',
        },
      ].filter(Boolean),
    },
    {
      id: 'workspace',
      label: 'Workspace',
      items: [
        {
          to: `${base}/team`,
          label: 'Team',
          icon: Users,
          ...BRAND,
          hint: 'Members, roles and invitations',
        },
        can(PERMISSIONS.ACTIVITY_READ) && {
          to: `${base}/activity`,
          label: 'Activity',
          icon: Activity,
          ...BRAND,
          hint: 'Audit trail of every change',
        },
        can(PERMISSIONS.WORKSPACE_UPDATE) && {
          to: `${base}/setup`,
          label: 'Setup checklist',
          icon: ClipboardList,
          ...BRAND,
          hint: 'What SocialHub needs to run by itself, and what to fix',
        },
        {
          to: `${base}/settings`,
          label: 'Settings',
          icon: Settings,
          ...NEUTRAL,
          hint: 'Workspace name, time zone and publishing mode',
        },
      ].filter(Boolean),
    },
  ].filter((section) => section.items.length > 0);
}

/** The way into the operator console. Platform admins only; nobody else has this entry. */
export function platformSections(user) {
  if (!isPlatformAdmin(user)) return [];
  return [
    {
      id: 'platform',
      label: 'Operator',
      items: [
        {
          to: '/admin',
          label: 'Admin console',
          icon: ShieldCheck,
          ...NEUTRAL,
          hint: 'Users, workspaces and system status of this SocialHub',
        },
      ],
    },
  ];
}

/** What the sidebar and the palette list outside an area: workspace pages, then the entry. */
export function shellSections(workspace, can, user) {
  return [...(workspace ? navSections(workspace.slug, can) : []), ...platformSections(user)];
}

/** The page the path belongs to (the longest matching prefix), or null. */
export function currentNavItem(items, pathname) {
  let best = null;
  for (const item of items) {
    const match = item.end
      ? pathname === item.to || pathname === `${item.to}/`
      : pathname === item.to || pathname.startsWith(`${item.to}/`);
    if (match && (!best || item.to.length > best.to.length)) best = item;
  }
  return best;
}
