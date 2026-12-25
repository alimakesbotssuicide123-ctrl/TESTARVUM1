import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appRouteHref,
  classifyRoute,
  landingSectionHref,
  ONBOARDING_COMPLETION_ROUTE,
  readRoute,
  sectionHref,
  SUPPORTED_ROUTES,
} from './route.ts';

const location = (protocol: string, hash = '', pathname = '/', search = '') => ({
  protocol,
  pathname,
  search,
  hash,
});

test('file routes are self-describing and do not retain prior application routes', () => {
  assert.deepEqual(readRoute(location('file:', '#/section/problem-context')), {
    path: '/', search: '', section: 'problem-context',
  });
  assert.deepEqual(readRoute(location('file:', '#/app/onboarding')), {
    path: '/app/onboarding', search: '', section: null,
  });
  assert.deepEqual(readRoute(location('file:', '#problem-context')), {
    path: '/', search: '', section: 'problem-context',
  });
});

test('file application routes preserve query strings', () => {
  assert.deepEqual(readRoute(location('file:', '#/app/overview?demo=true')), {
    path: '/app/overview', search: '?demo=true', section: null,
  });
});

test('malformed encoded file section does not throw', () => {
  assert.deepEqual(readRoute(location('file:', '#/section/%E0%A4%A')), {
    path: '/', search: '', section: null,
  });
});

test('HTTP routes keep pathname, query and section separate', () => {
  assert.deepEqual(readRoute(location('https:', '#problem-context', '/app/overview', '?demo=true')), {
    path: '/app/overview', search: '?demo=true', section: 'problem-context',
  });
});

test('navigation href helpers use separate file route namespaces', () => {
  assert.equal(sectionHref('problem-context', 'file:'), '#/section/problem-context');
  assert.equal(appRouteHref('/app/onboarding', 'file:'), '#/app/onboarding');
  assert.equal(sectionHref('problem-context', 'https:'), '#problem-context');
  assert.equal(appRouteHref('/app/overview', 'file:', '?demo=true'), '#/app/overview?demo=true');
  assert.equal(appRouteHref('/app/overview', 'https:', '?demo=true'), '/app/overview?demo=true');
  assert.equal(landingSectionHref('approach', 'https:', '/'), '#approach');
  assert.equal(landingSectionHref('approach', 'https:', '/demo'), '/#approach');
  assert.equal(landingSectionHref('approach', 'file:', '/demo'), '#/section/approach');
});

test('browser back/forward targets can be reconstructed from each file URL', () => {
  const landingSection = readRoute(location('file:', '#/section/problem-context'));
  const onboarding = readRoute(location('file:', '#/app/onboarding'));
  const backTarget = readRoute(location('file:', '#/section/problem-context'));
  const forwardTarget = readRoute(location('file:', '#/app/onboarding'));
  assert.equal(landingSection.path, '/');
  assert.equal(landingSection.section, 'problem-context');
  assert.equal(onboarding.path, '/app/onboarding');
  assert.deepEqual(backTarget, landingSection);
  assert.deepEqual(forwardTarget, onboarding);
});

test('classifyRoute enforces the explicit supported route set and rejects unknown routes', () => {
  assert.deepEqual(SUPPORTED_ROUTES, ['/', '/demo', '/app', '/app/overview', '/app/onboarding']);
  assert.equal(classifyRoute(''), 'landing');
  assert.equal(classifyRoute('/'), 'landing');
  assert.equal(classifyRoute('/demo'), 'demo');
  assert.equal(classifyRoute('/app'), 'app_dashboard');
  assert.equal(classifyRoute('/app/overview'), 'app_dashboard');
  assert.equal(classifyRoute('/app/onboarding'), 'app_onboarding');
  assert.equal(classifyRoute(ONBOARDING_COMPLETION_ROUTE), 'app_dashboard');

  // Unknown /app/... routes must NOT silently render the dashboard.
  assert.equal(classifyRoute('/app/unknown'), 'not_found');
  assert.equal(classifyRoute('/app/overview/extra'), 'not_found');
  assert.equal(classifyRoute('/app/settings'), 'not_found');
  assert.equal(classifyRoute('/app/'), 'not_found');

  // Unknown non-app routes must produce not_found fallback.
  assert.equal(classifyRoute('/problem-context'), 'not_found');
  assert.equal(classifyRoute('/nonexistent'), 'not_found');
});

test('bare file:// section anchors never parse as application routes', () => {
  for (const anchor of ['approach', 'advisory', 'about', 'problem-context']) {
    const parsed = readRoute(location('file:', `#${anchor}`));
    assert.equal(parsed.path, '/');
    assert.equal(parsed.section, anchor);
    assert.equal(classifyRoute(parsed.path), 'landing');
  }
});

test('query string is preserved across reconstructed HTTP and file Back/Forward transitions', () => {
  const httpWithQuery = readRoute(location('https:', '', '/app/overview', '?tab=fields&mode=check'));
  const httpDemo = readRoute(location('https:', '', '/demo', ''));
  assert.equal(httpWithQuery.search, '?tab=fields&mode=check');
  assert.equal(classifyRoute(httpWithQuery.path), 'app_dashboard');
  assert.equal(classifyRoute(httpDemo.path), 'demo');

  const fileWithQuery = readRoute(location('file:', '#/app/overview?demo=true&view=summary'));
  assert.equal(fileWithQuery.path, '/app/overview');
  assert.equal(fileWithQuery.search, '?demo=true&view=summary');
  assert.equal(classifyRoute(fileWithQuery.path), 'app_dashboard');
});
