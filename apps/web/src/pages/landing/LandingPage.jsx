/**
 * Public marketing landing page (`/` for signed-out visitors, `/welcome` for everyone).
 * It explains the whole product in plain language; copy lives in landingContent.js.
 * Light and dark themes share the app's preference (see useLandingTheme.js).
 */
import './landing.css';
import {
  ArrowRight,
  ArrowUp,
  Briefcase,
  Building2,
  Check,
  Lock,
  Menu,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/ui/Brand.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { cn } from '../../lib/utils.js';
import { LEGAL_LINKS } from '../legal/legalLinks.js';
import { HIGHLIGHTS, NAV_LINKS } from './landingContent.js';
import {
  CONTAINER,
  ComposerSection,
  CtaSection,
  FaqSection,
  FeaturesSection,
  HowItWorksSection,
  MetaSection,
  RoadmapSection,
  RolesSection,
  SecuritySection,
  StatsBand,
  TourSection,
} from './LandingSections.jsx';
import { HeroDashboard } from './LandingVisuals.jsx';
import { useLandingTheme } from './useLandingTheme.js';
import { prefersReducedMotion, useActiveSection, usePauseOffscreen } from './useMotion.js';

const PAGE_TITLE = 'SocialHub · Facebook Page management for creators and agencies';
const SECTION_IDS = NAV_LINKS.map(({ href }) => href.slice(1));

/** Smooth-scrolls to an in-page section without involving the router. */
function scrollToSection(event, href) {
  const target = document.getElementById(href.slice(1));
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  target.focus?.({ preventScroll: true });
}

/**
 * Page-level scroll state: whether the header is condensed, whether "back to top" shows, and
 * the reading progress written straight to the top bar and the back-to-top ring.
 */
function useScrollChrome() {
  const [scrolled, setScrolled] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const barRef = useRef(null);
  const ringRef = useRef(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const progress = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      setScrolled(y > 12);
      setShowTop(y > 900);
      if (barRef.current) barRef.current.style.transform = `scaleX(${progress})`;
      if (ringRef.current) ringRef.current.style.strokeDashoffset = String(1 - progress);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  return { scrolled, showTop, barRef, ringRef };
}

function ThemeSwitch({ isDark, onToggle }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label="Dark mode"
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={onToggle}
      className="lp-theme-switch"
    >
      <Sun aria-hidden="true" className="lp-theme-switch-mark left-[0.45rem]" />
      <Moon aria-hidden="true" className="lp-theme-switch-mark right-[0.45rem]" />
      <span aria-hidden="true" className="lp-theme-switch-thumb">
        <Sun className="lp-ts-sun" strokeWidth={2.25} />
        <Moon className="lp-ts-moon" strokeWidth={2.25} />
      </span>
    </button>
  );
}

function Header({ signedIn, scrolled, barRef, isDark, onToggleTheme }) {
  const [open, setOpen] = useState(false);
  const active = useActiveSection(SECTION_IDS);
  const listRef = useRef(null);
  const indicatorRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Slides the pill behind the active link (written to the DOM, so it costs no re-render).
  // Placed again once the header has finished condensing and on resize.
  useEffect(() => {
    const place = () => {
      const pill = indicatorRef.current;
      if (!pill) return;
      const link = active && listRef.current?.querySelector(`a[href="#${active}"]`);
      pill.style.opacity = link ? '1' : '0';
      if (!link) return;
      pill.style.translate = `${link.offsetLeft}px 0`;
      pill.style.width = `${link.offsetWidth}px`;
    };
    place();
    const settle = setTimeout(place, 650);
    window.addEventListener('resize', place);
    return () => {
      clearTimeout(settle);
      window.removeEventListener('resize', place);
    };
  }, [active, scrolled]);

  const onNav = (event, href) => {
    setOpen(false);
    scrollToSection(event, href);
  };
  // At the top of the page the header sits on the hero's navy band, so it uses the dark tokens;
  // once the page scrolls it becomes a frosted bar in the page's own theme.
  const condensed = scrolled || open;

  return (
    <header className="fixed inset-x-0 top-0 z-50">
      <div ref={barRef} aria-hidden="true" className="lp-scrollbar" />
      <div className={cn('lp-header', condensed ? 'is-condensed' : 'lp-on-ink')}>
        <div className="lp-header-row mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link to={signedIn ? '/welcome' : '/'} aria-label="SocialHub home" className="shrink-0">
            <Logo light={!condensed} />
          </Link>

          <nav aria-label="Landing page" className="hidden lg:block">
            <ul ref={listRef} className="relative flex items-center gap-0.5">
              <li ref={indicatorRef} aria-hidden="true" className="lp-nav-indicator" />
              {NAV_LINKS.map(({ href, label }) => (
                <li key={href} className="relative">
                  <a
                    href={href}
                    onClick={(event) => onNav(event, href)}
                    aria-current={active === href.slice(1) ? 'true' : undefined}
                    className={cn(
                      'block rounded-lg px-3 py-1.5 text-sm transition-colors',
                      active === href.slice(1)
                        ? 'text-(--lp-text)'
                        : 'text-(--lp-muted) hover:text-(--lp-text)',
                    )}
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeSwitch isDark={isDark} onToggle={onToggleTheme} />
            {signedIn ? (
              <Link to="/" className="lp-btn-primary h-9 px-4 text-sm max-[400px]:hidden">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="hidden rounded-lg px-3 py-1.5 text-sm font-medium text-(--lp-muted) transition-colors hover:text-(--lp-text) sm:inline-flex"
                >
                  Sign in
                </Link>
                <Link to="/register" className="lp-btn-primary h-9 px-4 text-sm max-[400px]:hidden">
                  Get started
                </Link>
              </>
            )}
            <button
              type="button"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-(--lp-text) ring-1 ring-(--lp-border-strong) transition-colors hover:bg-(--lp-hover) lg:hidden"
              aria-expanded={open}
              aria-controls="lp-mobile-nav"
              aria-label={open ? 'Close menu' : 'Open menu'}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {open && (
          <nav
            id="lp-mobile-nav"
            aria-label="Landing page"
            className="lp-mobile-nav border-t border-(--lp-border) lg:hidden"
          >
            <ul className="mx-auto grid max-w-7xl gap-1 p-3">
              {NAV_LINKS.map(({ href, label }, i) => (
                <li key={href} style={{ '--i': i }}>
                  <a
                    href={href}
                    onClick={(event) => onNav(event, href)}
                    className="flex items-center justify-between rounded-lg px-3 py-3 text-base text-(--lp-text) hover:bg-(--lp-hover)"
                  >
                    {label}
                    <ArrowRight className="h-4 w-4 text-(--lp-faint)" />
                  </a>
                </li>
              ))}
              {signedIn ? (
                <li className="min-[401px]:hidden" style={{ '--i': NAV_LINKS.length }}>
                  <Link to="/" className="lp-btn-primary mt-2 w-full">
                    Open dashboard
                  </Link>
                </li>
              ) : (
                <li className="mt-2 grid gap-2 sm:hidden" style={{ '--i': NAV_LINKS.length }}>
                  <Link to="/login" className="lp-btn-ghost w-full">
                    Sign in
                  </Link>
                  <Link to="/register" className="lp-btn-primary w-full min-[401px]:hidden">
                    Create your workspace
                  </Link>
                </li>
              )}
            </ul>
          </nav>
        )}
      </div>
    </header>
  );
}

const TRUST = [
  { icon: ShieldCheck, label: 'Official Meta Graph API' },
  { icon: Lock, label: 'Encrypted tokens' },
  { icon: Users, label: 'Role-based teams' },
];

const AUDIENCES = [
  { icon: Sparkles, label: 'Creators' },
  { icon: UserRound, label: 'Freelance social managers' },
  { icon: Building2, label: 'In-house brand teams' },
  { icon: Briefcase, label: 'Social media agencies' },
];

function Hero({ signedIn }) {
  return (
    <section aria-labelledby="hero-title" className="relative pt-32 pb-6 sm:pt-40 sm:pb-10">
      <div className="lp-hero-ink" aria-hidden="true" />

      <div className={cn(CONTAINER, 'relative text-center')}>
        <div className="lp-on-ink lp-rise">
          <p className="lp-eyebrow">
            <span className="lp-eyebrow-badge">New</span>
            Approvals, comments and team notifications
          </p>

          <h1
            id="hero-title"
            className="mx-auto mt-6 max-w-4xl text-[2.5rem] leading-[1.08] font-semibold tracking-[-0.035em] text-balance text-(--lp-text) sm:text-5xl lg:text-[4rem]"
          >
            <span className="block">Every client’s Facebook Pages.</span>{' '}
            <span className="lp-grad-text block">One calm workspace.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-pretty text-(--lp-muted) sm:text-lg">
            SocialHub connects your Facebook Pages through Meta’s official login, keeps every
            connection healthy, gives each teammate exactly the access they need, and lets your team
            write, review, schedule and publish posts without ever sharing a password. Instagram
            support is built and in testing with Meta.
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            {signedIn ? (
              <Link to="/" className="lp-btn-primary w-full sm:w-auto">
                Open your dashboard <ArrowRight className="lp-arrow h-4 w-4" />
              </Link>
            ) : (
              <Link to="/register" className="lp-btn-primary w-full sm:w-auto">
                Create your workspace <ArrowRight className="lp-arrow h-4 w-4" />
              </Link>
            )}
            <a
              href="#how-it-works"
              onClick={(event) => scrollToSection(event, '#how-it-works')}
              className="lp-btn-ghost w-full sm:w-auto"
            >
              See how it works
            </a>
          </div>

          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-(--lp-muted)">
            {TRUST.map(({ icon: Icon, label }) => (
              <li key={label} className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4 text-(--lp-kicker)" />
                {label}
              </li>
            ))}
          </ul>
        </div>

        <div className="lp-rise mt-14 sm:mt-16" style={{ '--lp-delay': '150ms' }}>
          <HeroDashboard />
        </div>
      </div>
    </section>
  );
}

/** Who it is for, then what it does at a glance: plain lists, no motion. */
function Highlights() {
  return (
    <section aria-label="Who SocialHub is for" className="relative py-14 sm:py-16">
      <div className={cn(CONTAINER, 'text-center')}>
        <p className="text-sm text-(--lp-faint)">
          Made for everyone who looks after social accounts
        </p>
        <ul className="mt-5 flex flex-wrap justify-center gap-x-8 gap-y-3">
          {AUDIENCES.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="inline-flex items-center gap-2 text-sm font-medium text-(--lp-text)"
            >
              <Icon className="h-4 w-4 text-(--lp-faint)" />
              {label}
            </li>
          ))}
        </ul>
        <ul
          aria-label="Highlights"
          className="mx-auto mt-10 grid max-w-5xl gap-x-8 gap-y-3 border-t border-(--lp-border) pt-8 text-left sm:grid-cols-2 lg:grid-cols-4"
        >
          {HIGHLIGHTS.map((item) => (
            <li key={item} className="flex items-start gap-2.5 text-sm text-(--lp-muted)">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-(--lp-accent)" strokeWidth={2.5} />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function BackToTop({ show, ringRef }) {
  return (
    <button
      type="button"
      className="lp-to-top"
      data-show={show}
      tabIndex={show ? 0 : -1}
      aria-hidden={!show}
      aria-label="Back to top"
      onClick={() =>
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      }
    >
      <svg
        viewBox="0 0 48 48"
        className="absolute inset-0 h-full w-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          ref={ringRef}
          cx="24"
          cy="24"
          r="22.5"
          fill="none"
          stroke="#5377c6"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength="1"
          strokeDasharray="1"
          strokeDashoffset="1"
        />
      </svg>
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}

const footerLink = 'text-(--lp-muted) transition-colors hover:text-(--lp-text)';

function Footer({ signedIn }) {
  const year = new Date().getFullYear();
  return (
    <footer className="lp-on-ink lp-footer-ink relative border-t border-(--lp-border) pt-16 pb-10">
      <div className={CONTAINER}>
        <div className="grid gap-10 sm:grid-cols-3 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="sm:col-span-3 md:col-span-1">
            <Logo light />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-(--lp-muted)">
              The team workspace for Facebook Pages and Instagram professional accounts, built for
              creators, social media managers and agencies.
            </p>
          </div>
          <nav aria-label="Product">
            <p className="text-sm font-semibold text-(--lp-text)">Product</p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {NAV_LINKS.map(({ href, label }) => (
                <li key={href}>
                  <a
                    href={href}
                    onClick={(event) => scrollToSection(event, href)}
                    className={footerLink}
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Account">
            <p className="text-sm font-semibold text-(--lp-text)">Get started</p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {signedIn ? (
                <li>
                  <Link to="/" className={footerLink}>
                    Open dashboard
                  </Link>
                </li>
              ) : (
                <>
                  <li>
                    <Link to="/register" className={footerLink}>
                      Create an account
                    </Link>
                  </li>
                  <li>
                    <Link to="/login" className={footerLink}>
                      Sign in
                    </Link>
                  </li>
                  <li>
                    <Link to="/forgot-password" className={footerLink}>
                      Reset your password
                    </Link>
                  </li>
                </>
              )}
            </ul>
          </nav>
          <nav aria-label="Legal">
            <p className="text-sm font-semibold text-(--lp-text)">Legal</p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {LEGAL_LINKS.map(({ path, title }) => (
                <li key={path}>
                  {/* Static pages outside the SPA: a plain link loads them from the server. */}
                  <a href={path} className={footerLink}>
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="mt-12 flex flex-col gap-3 border-t border-(--lp-border) pt-6 text-xs text-(--lp-faint) sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} SocialHub. All rights reserved.</p>
          <p className="max-w-xl sm:text-right">
            Facebook and Instagram are trademarks of Meta Platforms, Inc. SocialHub uses Meta’s
            official APIs and is not affiliated with or endorsed by Meta.
          </p>
        </div>
      </div>
    </footer>
  );
}

export default function LandingPage() {
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const { isDark, switchTheme } = useLandingTheme();
  const { scrolled, showTop, barRef, ringRef } = useScrollChrome();
  const mainRef = useRef(null);
  usePauseOffscreen(mainRef);

  // A layout effect, so the title is in place in the same commit as the page itself.
  useLayoutEffect(() => {
    const previous = document.title;
    document.title = PAGE_TITLE;
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="lp-root font-sans">
      <a
        href="#main"
        onClick={(event) => scrollToSection(event, '#main')}
        className="sr-only z-[80] rounded-full bg-white px-4 py-2 text-sm font-medium text-slate-900 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Header
        signedIn={signedIn}
        scrolled={scrolled}
        barRef={barRef}
        isDark={isDark}
        onToggleTheme={switchTheme}
      />
      <main ref={mainRef} id="main" tabIndex={-1} className="outline-none">
        <Hero signedIn={signedIn} />
        <Highlights />
        <FeaturesSection />
        <StatsBand />
        <HowItWorksSection />
        <TourSection />
        <ComposerSection />
        <RolesSection />
        <SecuritySection />
        <MetaSection />
        <RoadmapSection />
        <FaqSection />
        <CtaSection signedIn={signedIn} />
      </main>
      <Footer signedIn={signedIn} />
      <BackToTop show={showTop} ringRef={ringRef} />
    </div>
  );
}
