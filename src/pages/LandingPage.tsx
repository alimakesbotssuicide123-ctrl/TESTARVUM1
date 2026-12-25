import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  Droplets,
  Leaf,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { detectActiveFarm } from '../persistence/farmDetection';
import { appRouteHref } from '../routing/route';

function LandscapeIllustration() {
  return (
    <div className="relative isolate min-h-[360px] overflow-hidden rounded-[2rem] bg-[#dce9d6] shadow-[0_30px_80px_-42px_rgba(20,65,43,.45)] sm:min-h-[440px]">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#dcebdc_0%,#eaf0df_50%,#c6d9b9_100%)]" />
      <div className="absolute -right-12 top-10 h-36 w-36 rounded-full bg-[#f7edc7] blur-[1px]" />
      <svg
        viewBox="0 0 720 480"
        className="absolute inset-0 h-full w-full"
        role="img"
        aria-label="Illustration of terraced green agricultural fields beneath a soft morning sky"
        preserveAspectRatio="xMidYMid slice"
      >
        <path d="M0 250 C120 180 210 208 320 172 C450 130 560 165 720 100 L720 480 L0 480Z" fill="#9dbb8d" />
        <path d="M0 292 C130 225 240 270 360 220 C500 164 590 206 720 148 L720 480 L0 480Z" fill="#739b70" />
        <path d="M0 338 C150 260 260 320 390 270 C520 220 630 245 720 205 L720 480 L0 480Z" fill="#4e805c" />
        <path d="M0 380 C160 300 270 362 420 315 C540 278 630 292 720 260 L720 480 L0 480Z" fill="#2f674c" />
        <path d="M0 418 C150 354 280 405 430 365 C560 330 650 344 720 320 L720 480 L0 480Z" fill="#1d503d" />
        {[0, 1, 2, 3, 4].map((n) => (
          <path
            key={n}
            d={`M${-40 + n * 6} ${300 + n * 38} C150 ${235 + n * 35} 255 ${300 + n * 35} 390 ${250 + n * 35} S610 ${220 + n * 35} 760 ${190 + n * 35}`}
            fill="none"
            stroke="#d7e3bd"
            strokeWidth="3"
            opacity=".65"
          />
        ))}
        <g fill="none" stroke="#e9f0d8" strokeWidth="2" opacity=".75">
          <path d="M60 360 C130 330 185 335 235 350" />
          <path d="M430 315 C510 285 580 285 650 296" />
          <path d="M180 420 C250 395 305 400 360 414" />
        </g>
        <g fill="#285a42" opacity=".8">
          <path d="M92 242l-10 46h20z" />
          <path d="M116 230l-12 56h24z" />
          <path d="M630 192l-12 50h24z" />
          <path d="M660 180l-13 58h26z" />
        </g>
        <g fill="#f7f5e8" opacity=".7">
          <circle cx="128" cy="92" r="3" />
          <circle cx="184" cy="130" r="2" />
          <circle cx="535" cy="84" r="3" />
          <circle cx="580" cy="120" r="2" />
        </g>
      </svg>
      <div className="absolute left-5 top-5 rounded-full border border-white/70 bg-white/75 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[.16em] text-emerald-950 backdrop-blur-md sm:left-7 sm:top-7">
        Field-aware decision support
      </div>
      <div className="absolute bottom-5 left-5 right-5 rounded-2xl border border-white/60 bg-white/80 p-4 shadow-lg backdrop-blur-xl sm:bottom-7 sm:left-7 sm:right-7 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-emerald-800">
              Built around the field
            </p>
            <p className="mt-1 text-lg font-semibold tracking-tight text-slate-900">
              Context before action.
            </p>
          </div>
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-900 text-white">
            <Waves size={20} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  const protocol =
    typeof window === 'undefined' ? 'https:' : window.location.protocol;
  const app = (path: string) => appRouteHref(path, protocol);
  const [hasActiveFarm, setHasActiveFarm] = useState<boolean>(false);

  // Strictly read-only schema-validated farm check; performs zero writes or migrations.
  useEffect(() => {
    setHasActiveFarm(detectActiveFarm().hasActiveFarm);
  }, []);

  const primaryAppHref = hasActiveFarm ? app('/app/overview') : app('/app');
  const primaryAppLabel = hasActiveFarm ? 'Resume Active Farm' : 'Set up your farm';

  return (
    <PublicLayout
      currentPath="/"
      showMobileSectionNav
      ctaHref={hasActiveFarm ? app('/app/overview') : app('/app')}
      ctaLabel={hasActiveFarm ? 'Resume Farm' : 'Get started'}
    >
      <main id="main-content">
        <section className="mx-auto grid max-w-7xl items-center gap-10 px-5 pb-16 pt-12 sm:px-8 sm:pb-24 sm:pt-20 lg:grid-cols-[1.02fr_.98fr] lg:gap-14 lg:pt-24">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-900/10 bg-white/70 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[.16em] text-emerald-900">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" /> Precision irrigation advisory
            </div>
            <h1 className="mt-7 font-display text-[clamp(2.9rem,6.3vw,5.7rem)] font-extrabold leading-[.99] tracking-[-.065em] text-[#173d2c]">
              Make every drop <span className="text-[#7c9b61]">count.</span>
            </h1>
            <p className="mt-7 max-w-xl text-base leading-8 text-slate-600 sm:text-lg">
              A farmer-controlled decision-support prototype that brings field conditions, crop context and weather information together to help guide irrigation decisions.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <a
                href={primaryAppHref}
                className="inline-flex items-center justify-center gap-3 rounded-full bg-emerald-950 px-6 py-4 text-sm font-semibold text-white shadow-[0_14px_30px_-16px_rgba(6,78,59,.8)] transition hover:-translate-y-0.5 hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              >
                {primaryAppLabel} <ArrowRight size={17} />
              </a>
              <a
                href={app('/demo')}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-emerald-950/15 bg-white/70 px-6 py-4 text-sm font-semibold text-emerald-950 transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              >
                Explore simulated demo <ArrowDown size={16} />
              </a>
            </div>
            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-emerald-950/10 pt-6 text-xs font-medium text-slate-500">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck size={15} className="text-emerald-800" /> Farmer remains in control
              </span>
              <span className="inline-flex items-center gap-2">
                <Droplets size={15} className="text-emerald-800" /> Three advisory outcomes
              </span>
            </div>
          </div>
          <LandscapeIllustration />
        </section>

        <section id="approach" className="scroll-mt-28 bg-[#eaf0e5] py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-800">
                The challenge
              </p>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-[#173d2c] sm:text-5xl">
                Irrigation decisions need more than a single reading.
              </h2>
              <p className="mt-5 text-base leading-8 text-slate-600">
                Soil, crop stage, weather and the reliability of available information all matter. ARVUM is designed to bring those inputs into one advisory recommendation workflow.
              </p>
            </div>
            <div className="mt-12 grid gap-4 md:grid-cols-3">
              <article className="rounded-3xl border border-white/80 bg-white/75 p-7">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e5efdf] text-emerald-900">
                  <Droplets size={21} />
                </span>
                <h3 className="mt-6 text-lg font-bold text-slate-900">Water context</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  Consider soil-water information and rainfall context rather than treating a moisture value in isolation.
                </p>
              </article>
              <article className="rounded-3xl border border-white/80 bg-white/75 p-7">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e5efdf] text-emerald-900">
                  <Leaf size={21} />
                </span>
                <h3 className="mt-6 text-lg font-bold text-slate-900">Crop context</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  Keep crop variety and growth stage visible as part of the information used to assess a field.
                </p>
              </article>
              <article className="rounded-3xl border border-white/80 bg-white/75 p-7">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e5efdf] text-emerald-900">
                  <CheckCircle2 size={21} />
                </span>
                <h3 className="mt-6 text-lg font-bold text-slate-900">Data awareness</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  Make missing, uncertain, simulated or unverified information visible instead of hiding its limitations.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section id="advisory" className="scroll-mt-28 py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
              <div className="max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-800">
                  The advisory
                </p>
                <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-[#173d2c] sm:text-5xl">
                  Three clear outcomes. Farmer judgement stays central.
                </h2>
              </div>
              <p className="max-w-sm text-sm leading-7 text-slate-600">
                These are the prototype's three recommendation labels. This explainer is educational and does not reproduce calculation thresholds.
              </p>
            </div>
            <div className="mt-12 grid gap-4 lg:grid-cols-3">
              <article className="rounded-3xl border border-emerald-900/10 bg-white p-7 shadow-[0_18px_55px_-42px_rgba(20,65,43,.5)]">
                <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-emerald-800">
                  Outcome 01
                </span>
                <h3 className="mt-6 font-display text-2xl font-bold text-emerald-950">IRRIGATE</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  The advisory indicates that irrigation should be considered. The farmer reviews the supporting information and makes the decision.
                </p>
              </article>
              <article className="rounded-3xl border border-amber-900/10 bg-white p-7 shadow-[0_18px_55px_-42px_rgba(20,65,43,.5)]">
                <span className="rounded-full bg-amber-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-amber-800">
                  Outcome 02
                </span>
                <h3 className="mt-6 font-display text-2xl font-bold text-amber-900">WAIT</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  The available information does not currently indicate that irrigation is needed. Conditions can be reviewed again as they change.
                </p>
              </article>
              <article className="rounded-3xl border border-slate-900/10 bg-white p-7 shadow-[0_18px_55px_-42px_rgba(20,65,43,.5)]">
                <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-slate-700">
                  Outcome 03
                </span>
                <h3 className="mt-6 font-display text-2xl font-bold text-slate-800">REVIEW</h3>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  The farmer checks the information identified as missing, uncertain, or requiring verification before making a decision.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section id="about" className="scroll-mt-28 bg-[#173d2c] py-16 text-white sm:py-20">
          <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 sm:px-8 md:flex-row md:items-center md:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[.2em] text-[#b9d2a7]">
                About ARVUM
              </p>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Smarter irrigation. Stronger harvests.
              </h2>
              <p className="mt-4 text-sm leading-7 text-emerald-50/75">
                ARVUM is a precision-irrigation advisory prototype being developed for smallholder farming contexts, with an initial focus on Nashik, Maharashtra. It is a decision-support concept, not a validated field deployment.
              </p>
            </div>
            <a
              href={primaryAppHref}
              className="inline-flex shrink-0 items-center justify-center gap-3 rounded-full bg-[#dbe9ce] px-6 py-4 text-sm font-bold text-emerald-950 transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              {hasActiveFarm ? 'Resume Active Farm' : 'Begin setup'} <ArrowRight size={17} />
            </a>
          </div>
        </section>
      </main>
    </PublicLayout>
  );
}
