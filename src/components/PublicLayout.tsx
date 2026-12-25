import type { ReactNode } from 'react';
import {
  ArrowRight,
  ClipboardList,
  Compass,
  Info,
  Sprout,
} from 'lucide-react';
import { appRouteHref, landingSectionHref } from '../routing/route';

interface PublicLayoutProps {
  currentPath: string;
  children: ReactNode;
  showMobileSectionNav?: boolean;
  ctaHref?: string;
  ctaLabel?: string;
}

function BrandMark() {
  return (
    <span
      className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-950 text-white shadow-sm"
      aria-hidden="true"
    >
      <Sprout size={22} strokeWidth={1.8} />
    </span>
  );
}

/**
 * Shared public chrome (skip link, navigation, footer, mobile section bar)
 * reused strictly by public Stage 5A surfaces (LandingPage, SimulatedDemoPage,
 * and NotFoundView). Does not wrap or alter DashboardApp.
 */
export function PublicLayout({
  currentPath,
  children,
  showMobileSectionNav = true,
  ctaHref,
  ctaLabel = 'Get started',
}: PublicLayoutProps) {
  const protocol =
    typeof window === 'undefined' ? 'https:' : window.location.protocol;
  const homeHref = appRouteHref('/', protocol);
  const resolvedCtaHref = ctaHref ?? appRouteHref('/app', protocol);
  const sectionLink = (id: string) =>
    landingSectionHref(id, protocol, currentPath);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f7f8f3] text-slate-900 flex flex-col">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-full bg-white px-4 py-2 text-sm font-semibold text-emerald-950 shadow-md focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:outline focus:outline-2 focus:outline-emerald-700"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6 sm:pt-5">
        <nav
          aria-label="Main navigation"
          className="mx-auto flex max-w-7xl items-center justify-between rounded-full border border-white/80 bg-white/85 px-4 py-3 shadow-[0_12px_40px_-28px_rgba(15,45,30,.4)] backdrop-blur-xl sm:px-6"
        >
          <a
            href={homeHref}
            className="flex items-center gap-3 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
          >
            <BrandMark />
            <span>
              <span className="block font-display text-lg font-extrabold tracking-tight">
                ARVUM
              </span>
              <span className="-mt-0.5 block text-[9px] font-semibold uppercase tracking-[.2em] text-emerald-800">
                Smarter irrigation
              </span>
            </span>
          </a>

          <div className="hidden items-center gap-7 text-sm font-medium text-slate-600 md:flex">
            <a
              className="rounded hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              href={sectionLink('approach')}
            >
              Our approach
            </a>
            <a
              className="rounded hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              href={sectionLink('advisory')}
            >
              The advisory
            </a>
            <a
              className="rounded hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              href={sectionLink('about')}
            >
              About ARVUM
            </a>
          </div>

          <a
            href={resolvedCtaHref}
            className="inline-flex items-center gap-2 rounded-full bg-emerald-950 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 sm:px-5 sm:text-sm"
          >
            {ctaLabel} <ArrowRight size={15} />
          </a>
        </nav>
      </header>

      <div className="flex-1">{children}</div>

      <footer
        className={`bg-[#102d22] px-5 py-7 text-xs text-emerald-50/65 sm:px-8 ${
          showMobileSectionNav ? 'pb-24 md:pb-7' : ''
        }`}
      >
        <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} ARVUM · Smarter irrigation. Stronger harvests.</span>
          <span>Prototype · Farmer-controlled decision support · No live hardware connection</span>
        </div>
      </footer>

      {showMobileSectionNav && (
        <nav
          aria-label="Mobile section navigation"
          className="fixed inset-x-3 bottom-3 z-50 grid grid-cols-3 rounded-2xl border border-white/80 bg-white/90 p-2 shadow-[0_16px_45px_-20px_rgba(15,45,30,.45)] backdrop-blur-xl md:hidden"
        >
          <a
            href={sectionLink('approach')}
            className="flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-[10px] font-semibold text-slate-600 hover:bg-emerald-50 hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            <Compass size={17} />
            Approach
          </a>
          <a
            href={sectionLink('advisory')}
            className="flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-[10px] font-semibold text-slate-600 hover:bg-emerald-50 hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            <ClipboardList size={17} />
            Advisory
          </a>
          <a
            href={sectionLink('about')}
            className="flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-[10px] font-semibold text-slate-600 hover:bg-emerald-50 hover:text-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            <Info size={17} />
            About
          </a>
        </nav>
      )}
    </div>
  );
}
