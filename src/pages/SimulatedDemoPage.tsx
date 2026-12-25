import { useState } from 'react';
import { ArrowLeft, ArrowRight, FlaskConical, ShieldCheck } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { appRouteHref } from '../routing/route';

type DemoOutcome = 'IRRIGATE' | 'WAIT' | 'REVIEW';

const scenarios: Array<{
  outcome: DemoOutcome;
  title: string;
  context: string;
  explanation: string;
  tone: string;
}> = [
  {
    outcome: 'IRRIGATE',
    title: 'Irrigation may be appropriate',
    context: 'Illustrative field context',
    explanation:
      'The advisory presents an irrigation consideration for the farmer to review. This is a teaching example, not a calculation from a real field.',
    tone: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  },
  {
    outcome: 'WAIT',
    title: 'Continue observing conditions',
    context: 'Illustrative field context',
    explanation:
      'The advisory presents a wait outcome based on an example scenario. The farmer can reassess when field or weather information changes.',
    tone: 'border-amber-200 bg-amber-50 text-amber-900',
  },
  {
    outcome: 'REVIEW',
    title: 'Check the information first',
    context: 'Illustrative field context',
    explanation:
      'The farmer checks the information identified as missing, uncertain, or requiring verification before making a decision.',
    tone: 'border-slate-200 bg-slate-100 text-slate-800',
  },
];

export function SimulatedDemoPage() {
  const [selected, setSelected] = useState<DemoOutcome>('REVIEW');
  const active = scenarios.find((item) => item.outcome === selected)!;
  const protocol =
    typeof window === 'undefined' ? 'https:' : window.location.protocol;
  const homeHref = appRouteHref('/', protocol);
  const setupHref = appRouteHref('/app', protocol);

  return (
    <PublicLayout
      currentPath="/demo"
      showMobileSectionNav={false}
      ctaHref={setupHref}
      ctaLabel="Get started"
    >
      <main id="main-content" className="px-4 py-8 text-slate-900 sm:px-8 sm:py-12">
        <div className="mx-auto max-w-5xl">
          <a
            href={homeHref}
            className="inline-flex items-center gap-2 rounded text-sm font-semibold text-emerald-900 hover:text-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
          >
            <ArrowLeft size={16} /> Back to ARVUM
          </a>
          <div className="mt-8 rounded-[2rem] border border-emerald-900/10 bg-white p-6 shadow-[0_24px_70px_-48px_rgba(20,65,43,.45)] sm:p-10">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-emerald-900">
                <FlaskConical size={13} /> Simulated experience
              </span>
              <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-slate-600">
                <ShieldCheck size={13} /> No farm data is changed
              </span>
            </div>
            <p className="mt-8 text-xs font-bold uppercase tracking-[.2em] text-emerald-800">
              ARVUM · Interactive explainer
            </p>
            <h1 className="mt-3 max-w-2xl font-display text-3xl font-extrabold tracking-tight text-[#173d2c] sm:text-5xl">
              Explore the three advisory outcomes.
            </h1>
            <p className="mt-5 max-w-2xl text-sm leading-7 text-slate-600">
              Choose an example outcome to understand how ARVUM communicates an advisory. These are illustrative descriptions only; they do not run the agricultural engine or represent a live field evaluation.
            </p>
            <div
              className="mt-9 grid gap-3 sm:grid-cols-3"
              role="group"
              aria-label="Choose an illustrative advisory outcome"
            >
              {scenarios.map((scenario) => (
                <button
                  key={scenario.outcome}
                  type="button"
                  onClick={() => setSelected(scenario.outcome)}
                  aria-pressed={selected === scenario.outcome}
                  className={`rounded-2xl border px-4 py-5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 ${
                    selected === scenario.outcome
                      ? 'border-emerald-900 bg-emerald-950 text-white shadow-lg'
                      : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-800/40 hover:bg-emerald-50/50'
                  }`}
                >
                  <span className="block text-[10px] font-bold uppercase tracking-[.15em] opacity-70">
                    Example outcome
                  </span>
                  <span className="mt-2 block text-lg font-bold">{scenario.outcome}</span>
                </button>
              ))}
            </div>
            <section
              className={`mt-5 rounded-3xl border p-6 sm:p-8 ${active.tone}`}
              aria-live="polite"
              aria-atomic="true"
            >
              <p className="text-[10px] font-bold uppercase tracking-[.18em] opacity-70">
                {active.context}
              </p>
              <h2 className="mt-3 font-display text-2xl font-bold">{active.title}</h2>
              <p className="mt-3 max-w-2xl text-sm leading-7">{active.explanation}</p>
              <p className="mt-6 border-t border-current/15 pt-4 text-xs font-semibold">
                The farmer remains responsible for the final decision. No pump or irrigation equipment is controlled by this demo.
              </p>
            </section>
            <div className="mt-8 flex flex-col gap-3 border-t border-slate-100 pt-7 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-xl text-xs leading-6 text-slate-500">
                This public demo uses temporary page state only. It does not load or modify the saved farm workspace, calibration records or advisory history.
              </p>
              <a
                href={setupHref}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-emerald-950 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
              >
                Set up your farm <ArrowRight size={16} />
              </a>
            </div>
          </div>
        </div>
      </main>
    </PublicLayout>
  );
}
