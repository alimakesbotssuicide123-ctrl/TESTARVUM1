export interface AppRoute {
  path: string;
  search: string;
  section: string | null;
}

export type RouteKind =
  | 'landing'
  | 'demo'
  | 'app_dashboard'
  | 'app_onboarding'
  | 'not_found';

export const ONBOARDING_COMPLETION_ROUTE = '/app/overview' as const;

export const SUPPORTED_ROUTES = [
  '/',
  '/demo',
  '/app',
  '/app/overview',
  '/app/onboarding',
] as const;

function decodeSection(value: string): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Normalize a route pathname without stripping the root slash. */
export function normalizeRoutePath(path: string): string {
  if (!path || path === '/') return '/';
  return path.startsWith('/') ? path : `/${path}`;
}

/** Classify a parsed route path strictly against supported Stage 5A routes. */
export function classifyRoute(path: string): RouteKind {
  const normalized = normalizeRoutePath(path);
  switch (normalized) {
    case '/':
      return 'landing';
    case '/demo':
      return 'demo';
    case '/app':
    case '/app/overview':
      return 'app_dashboard';
    case '/app/onboarding':
      return 'app_onboarding';
    default:
      return 'not_found';
  }
}

/** Parse routes without relying on module-level state. */
export function readRoute(
  locationLike: Pick<Location, 'protocol' | 'pathname' | 'search' | 'hash'>
): AppRoute {
  if (locationLike.protocol === 'file:') {
    const raw = locationLike.hash.replace(/^#/, '');

    if (raw.startsWith('/section/')) {
      return {
        path: '/',
        search: '',
        section: decodeSection(raw.slice('/section/'.length)),
      };
    }

    if (raw.startsWith('/')) {
      const queryIndex = raw.indexOf('?');
      return {
        path: queryIndex >= 0 ? raw.slice(0, queryIndex) || '/' : raw || '/',
        search: queryIndex >= 0 ? raw.slice(queryIndex) : '',
        section: null,
      };
    }

    // A bare file:// hash is a landing-page anchor, never a remembered app route.
    return { path: '/', search: '', section: decodeSection(raw) };
  }

  return {
    path: locationLike.pathname || '/',
    search: locationLike.search,
    section: decodeSection(locationLike.hash.replace(/^#/, '')),
  };
}

export function sectionHref(sectionId: string, protocol: string): string {
  return protocol === 'file:'
    ? `#/section/${encodeURIComponent(sectionId)}`
    : `#${encodeURIComponent(sectionId)}`;
}

/** Build a link to a landing-page section that works from non-root public pages too. */
export function landingSectionHref(
  sectionId: string,
  protocol: string,
  currentPath: string
): string {
  if (protocol === 'file:') {
    return `#/section/${encodeURIComponent(sectionId)}`;
  }
  const normalized = normalizeRoutePath(currentPath);
  const encoded = encodeURIComponent(sectionId);
  return normalized === '/' ? `#${encoded}` : `/#${encoded}`;
}

export function appRouteHref(path: string, protocol: string, search = ''): string {
  const normalized = normalizeRoutePath(path);
  const normalizedSearch =
    search && !search.startsWith('?') ? `?${search}` : search;
  return protocol === 'file:'
    ? `#${normalized}${normalizedSearch}`
    : `${normalized}${normalizedSearch}`;
}

/** Programmatically transition the browser URL for both HTTP and file:// modes. */
export function navigateToRoute(
  targetPath: string,
  options: { replace?: boolean; search?: string } = {}
): void {
  if (typeof window === 'undefined') return;
  const href = appRouteHref(
    targetPath,
    window.location.protocol,
    options.search ?? ''
  );

  if (window.location.protocol === 'file:') {
    if (options.replace) {
      window.location.replace(href);
    } else {
      window.location.hash = href;
    }
    return;
  }

  if (options.replace) {
    window.history.replaceState(null, '', href);
  } else {
    window.history.pushState(null, '', href);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}
