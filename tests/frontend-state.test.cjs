const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const React = require('react');
const ts = require('typescript');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1/',
});
global.window = dom.window;
global.document = dom.window.document;
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
global.localStorage = dom.window.localStorage;
global.Event = dom.window.Event;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = require('react-dom/client');
const { act } = React;

function loadHook(relativePath, mocks = {}) {
  const filename = path.join(__dirname, '..', relativePath);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded.require = (id) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id));
  loaded._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    filename
  );
  return loaded.exports;
}

function renderHook(hook, initialProps) {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const root = createRoot(element);
  let current;
  function Harness(props) {
    current = hook(props);
    return null;
  }
  return {
    get current() {
      return current;
    },
    async render(props = initialProps) {
      await act(async () => root.render(React.createElement(Harness, props)));
    },
    async close() {
      await act(async () => root.unmount());
      element.remove();
    },
  };
}

test('signup errors offer a generic verification recovery path', async () => {
  const element =
    (tag) =>
    ({ children, initial, animate, transition, whileHover, whileTap, ...props }) =>
      React.createElement(tag, props, children);
  const input = () => null;
  const { SignupForm } = loadHook('src/components/features/auth/SignupForm.tsx', {
    'react-hook-form': {
      useForm: () => ({
        register: () => ({}),
        handleSubmit: (callback) => (event) => {
          event.preventDefault();
          return callback({ email: 'student@example.edu', password: 'synthetic', fullName: 'Student' });
        },
        formState: { errors: {} },
        control: {},
      }),
      useWatch: () => '',
    },
    '@hookform/resolvers/zod': { zodResolver: () => () => {} },
    'framer-motion': { motion: { div: element('div'), p: element('p'), button: element('button'), svg: element('svg') } },
    '@/lib/validation/auth': { signupSchema: {} },
    './index': {
      AuthInput: input,
      PasswordInput: input,
      AuthCard: ({ children }) => React.createElement('div', null, children),
      VerificationPending: ({ email }) => React.createElement('p', null, `Recovery for ${email}`),
    },
    'lucide-react': { Mail: input, Lock: input, User: input, CheckCircle: input, AlertCircle: input },
    'next/link': { __esModule: true, default: element('a') },
    'next/navigation': { useRouter: () => ({}) },
    '@/contexts/AuthContext': { useAuth: () => ({ signup: async () => { throw new Error('Signup failed'); } }) },
    '@/contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(React.createElement(SignupForm)));
    await act(async () => container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    assert.match(container.textContent, /Wait at least 60 seconds between requests/);
    const recovery = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Request verification email');
    assert.ok(recovery);
    await act(async () => recovery.click());
    assert.match(container.textContent, /Recovery for student@example\.edu/);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('verification resend explains the cooldown after failure and on a generic success', async () => {
  const element =
    (tag) =>
    ({ children, initial, animate, transition, whileHover, whileTap, ...props }) =>
      React.createElement(tag, props, children);
  let shouldFail = true;
  const { VerificationPending } = loadHook('src/components/features/auth/VerificationPending.tsx', {
    'framer-motion': { motion: { div: element('div'), p: element('p'), li: element('li'), button: element('button') } },
    'lucide-react': { Mail: () => null, Loader: () => null },
    '@/services/api/auth.service': {
      authService: { resendVerification: async () => { if (shouldFail) throw new Error('synthetic'); } },
    },
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const originalError = console.error;
  console.error = () => {};
  try {
    await act(async () => root.render(React.createElement(VerificationPending, { email: 'student@example.edu', fullName: 'Student' })));
    assert.match(container.textContent, /Wait at least 60 seconds between verification email requests/);
    await act(async () => container.querySelector('button').click());
    assert.match(container.textContent, /Failed to resend email\. Wait at least 60 seconds before trying again/);
    shouldFail = false;
    await act(async () => container.querySelector('button').click());
    assert.match(container.textContent, /If eligible, an email will be sent\. Wait at least 60 seconds between requests/);
  } finally {
    console.error = originalError;
    await act(async () => root.unmount());
    container.remove();
  }
});

test('global navigation is not duplicated on dashboard routes', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  let pathname = '/dashboard/messages';
  const element =
    (tag) =>
    ({ children, whileHover, whileTap, ...props }) =>
      React.createElement(tag, props, children);
  const { Navbar } = loadHook('src/components/layout/Navbar.tsx', {
    'next/link': { __esModule: true, default: element('a') },
    'next/navigation': { useRouter: () => ({}), usePathname: () => pathname },
    'framer-motion': {
      motion: {
        nav: element('nav'),
        div: element('div'),
        a: element('a'),
        button: element('button'),
      },
      AnimatePresence: element('div'),
    },
    'lucide-react': { Menu: element('span'), X: element('span') },
    '@/components/ui': {
      PremiumButton: element('button'),
      Container: element('div'),
      Logo: element('span'),
    },
    '@/lib/utils': {},
    '@/contexts/AuthContext': { useAuth: () => ({ isAuthenticated: true }) },
    '@/contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
  });
  assert.equal(renderToStaticMarkup(React.createElement(Navbar)), '');
  pathname = '/marketplace';
  assert.match(renderToStaticMarkup(React.createElement(Navbar)), /<nav/);
});

test('dashboard profile menu exposes its state and a single settings link', async () => {
  const element =
    (tag) =>
    ({ children, whileHover, initial, animate, exit, transition, ...props }) =>
      React.createElement(tag, props, children);
  const { DashboardNavbar } = loadHook('src/components/dashboard/DashboardNavbar.tsx', {
    'next/link': { __esModule: true, default: element('a') },
    'next/image': { __esModule: true, default: element('img') },
    'next/navigation': { useRouter: () => ({}) },
    'framer-motion': {
      motion: { nav: element('nav'), div: element('div'), button: element('button') },
    },
    'lucide-react': {
      Menu: element('span'),
      Bell: element('span'),
      LogOut: element('span'),
      MessageCircle: element('span'),
    },
    '@/lib/utils': {},
    '@/hooks/useDashboard': { useCurrentUser: () => ({ user: { name: 'Synthetic Student' } }) },
    '@/contexts/AuthContext': { useAuth: () => ({ logout() {} }) },
    '@/contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
    '@/contexts/MessagingContext': {
      useMessaging: () => ({ unreadCount: 0, notificationUnreadCount: 0 }),
    },
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(React.createElement(DashboardNavbar, { onMenuClick() {}, sidebarOpen: false }))
    );
    const profile = container.querySelector('button[aria-expanded="false"]:not([aria-label])');
    assert.ok(profile);
    await act(async () => profile.click());
    assert.equal(profile.getAttribute('aria-expanded'), 'true');
    const settings = container.querySelector('a[href="/dashboard/settings"]');
    assert.ok(settings);
    assert.equal(settings.textContent, 'Settings');
    assert.equal(settings.querySelector('button'), null);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('marketplace filters have associated visible labels', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const element =
    (tag) =>
    ({ children, initial, animate, variants, ...props }) =>
      React.createElement(tag, props, children);
  const { default: MarketplacePage } = loadHook('src/app/marketplace/page.tsx', {
    'framer-motion': { motion: { div: element('div') } },
    'lucide-react': { Loader: element('span'), Plus: element('span'), Heart: element('span') },
    '@/components/ui': { Container: element('div') },
    '@/services/api/marketplace.service': { marketplaceService: {} },
    '@/contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
    '@/contexts/AuthContext': { useAuth: () => ({ user: null }) },
    'next/link': { __esModule: true, default: element('a') },
    'next/image': { __esModule: true, default: element('img') },
  });
  const rendered = new JSDOM(renderToStaticMarkup(React.createElement(MarketplacePage)));
  const controls = [...rendered.window.document.querySelectorAll('input, select')];
  assert.equal(controls.length, 9);
  for (const control of controls) {
    assert.ok(control.labels.length, `${control.id || control.tagName} has no associated label`);
    assert.ok(control.labels[0].textContent.trim());
  }
});

test('marketplace retries a failed request and renders recovered products', async () => {
  const element =
    (tag) =>
    ({ children, initial, animate, variants, transition, whileHover, ...props }) =>
      React.createElement(tag, props, children);
  let requests = 0;
  let resolveRetry;
  const product = {
    id: 'synthetic-recovered-product',
    title: 'Recovered synthetic product',
    description: 'Synthetic retry fixture',
    price: 12,
    location: 'Synthetic Test City',
    condition: 'good',
    category: 'textbooks',
    images: [],
    isAvailable: true,
    seller: { id: 'synthetic-user', name: 'Synthetic Seller', isVerified: true },
    views: 0,
    interested: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const addToast = () => {};
  const { default: MarketplacePage } = loadHook('src/app/marketplace/page.tsx', {
    'framer-motion': { motion: { div: element('div') } },
    'lucide-react': { Loader: element('span'), Plus: element('span'), Heart: element('span') },
    '@/components/ui': { Container: element('div') },
    '@/services/api/marketplace.service': {
      marketplaceService: {
        async getAllProducts() {
          requests += 1;
          if (requests === 1) throw new Error('Synthetic temporary outage');
          return new Promise((resolve) => {
            resolveRetry = resolve;
          });
        },
      },
    },
    '@/contexts/ToastContext': { useToast: () => ({ addToast }) },
    '@/contexts/AuthContext': { useAuth: () => ({ user: null }) },
    'next/link': { __esModule: true, default: element('a') },
    'next/image': { __esModule: true, default: element('img') },
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(React.createElement(MarketplacePage)));
    assert.match(container.textContent, /Synthetic temporary outage/);
    assert.ok(container.querySelector('[role="alert"]'));
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Retry'
    );
    assert.ok(retry, 'a visible Retry button is rendered for the failed request');
    await act(async () => retry.click());
    assert.equal(requests, 2);
    assert.equal(
      container.querySelector('[role="status"]').textContent.trim(),
      'Loading products...'
    );
    await act(async () =>
      resolveRetry({
        data: [product],
        pagination: { page: 1, limit: 12, total: 1, pages: 1 },
      })
    );
    assert.match(container.textContent, /Recovered synthetic product/);
    assert.equal(
      container.querySelector('[role="status"]').textContent.trim(),
      '1 product loaded.'
    );
    const resultsRegion = container.querySelector(
      '[role="region"][aria-label="Marketplace products"]'
    );
    assert.ok(resultsRegion);
    assert.equal(document.activeElement, resultsRegion);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('marketplace renders user-supplied product text as text, not markup', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const payload = '<img src=x onerror="document.documentElement.dataset.xssProbe=1">';
  const product = {
    id: 'synthetic-xss-product',
    title: payload,
    description: 'Synthetic XSS rendering regression',
    price: 10,
    location: 'Synthetic Test City',
    condition: 'good',
    category: 'other',
    images: [],
    isAvailable: true,
    views: 0,
    interested: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const stateValues = [[product], false, null, 0, 1, 1, null, new Set(), { sort: 'newest' }];
  const react = {
    ...React,
    useState: () => [stateValues.shift()],
    useEffect() {},
  };
  const element =
    (tag) =>
    ({ children, initial, animate, variants, ...props }) =>
      React.createElement(tag, props, children);
  const { default: MarketplacePage } = loadHook('src/app/marketplace/page.tsx', {
    react,
    'framer-motion': { motion: { div: element('div') } },
    'lucide-react': { Loader: element('span'), Plus: element('span'), Heart: element('span') },
    '@/components/ui': { Container: element('div') },
    '@/services/api/marketplace.service': { marketplaceService: {} },
    '@/contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
    '@/contexts/AuthContext': { useAuth: () => ({ user: null }) },
    'next/link': { __esModule: true, default: element('a') },
    'next/image': { __esModule: true, default: element('img') },
  });
  const html = renderToStaticMarkup(React.createElement(MarketplacePage));

  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img[^>]+onerror=/i);
  assert.equal(stateValues.length, 0);
});

test('single-image upload remains available to replace an existing image', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const element =
    (tag) =>
    ({ children, ...props }) =>
      React.createElement(tag, props, children);
  const { ImageUpload } = loadHook('src/components/ui/ImageUpload.tsx', {
    'lucide-react': { X: element('span') },
    '@/services/upload.service': { uploadService: {} },
    '@/lib/image-url': { getStagedImageAssetId: () => null },
    './SafeImage': { SafeImage: element('img') },
  });
  const rendered = new JSDOM(
    renderToStaticMarkup(
      React.createElement(ImageUpload, {
        label: 'Profile picture',
        purpose: 'avatar',
        maxImages: 1,
        value: ['https://images.example.edu/legacy-avatar.jpg'],
        onChange() {},
      })
    )
  );
  const button = rendered.window.document.querySelector('button');
  assert.ok(button);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Replace image');
});

test('saved-resource status follows the current resource and ignores stale responses', async () => {
  const pending = new Map();
  const changes = [];
  const service = {
    isSaved: (id) =>
      new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      }),
    save: async (id) => changes.push(['save', id]),
    unsave: async (id) => changes.push(['unsave', id]),
  };
  const { useSavedResource } = loadHook('src/hooks/useSavedResource.ts', {
    '@/contexts/AuthContext': {
      useAuth: () => ({ user: { id: 'user-a' }, isAuthenticated: true, isLoading: false }),
    },
    '@/services/api/saved-resource.service': {
      savedListingService: service,
      savedRoommateService: service,
    },
  });
  const hook = renderHook(({ id }) => useSavedResource('listing', id), { id: 'one' });
  try {
    await hook.render();
    assert.equal(hook.current.isLoading, true);
    await act(async () => hook.current.toggle());
    assert.deepEqual(changes, []);
    await hook.render({ id: 'two' });
    await act(async () => pending.get('one').resolve(true));
    assert.equal(hook.current.isLoading, true);
    assert.equal(hook.current.isSaved, false);
    await act(async () => pending.get('two').resolve(true));
    assert.equal(hook.current.isSaved, true);
    assert.equal(hook.current.isLoading, false);
    await act(async () => hook.current.toggle());
    assert.deepEqual(changes, [['unsave', 'two']]);
    assert.equal(hook.current.isSaved, false);
  } finally {
    await hook.close();
  }
});

test('a failed saved-status lookup prevents an unsafe toggle', async () => {
  let changes = 0;
  const service = {
    isSaved: async () => {
      throw new Error('Status unavailable');
    },
    save: async () => changes++,
    unsave: async () => changes++,
  };
  const { useSavedResource } = loadHook('src/hooks/useSavedResource.ts', {
    '@/contexts/AuthContext': {
      useAuth: () => ({ user: { id: 'user-a' }, isAuthenticated: true, isLoading: false }),
    },
    '@/services/api/saved-resource.service': {
      savedListingService: service,
      savedRoommateService: service,
    },
  });
  const hook = renderHook(() => useSavedResource('roommate', 'one'));
  try {
    await hook.render();
    assert.equal(hook.current.error, 'Status unavailable');
    await act(async () => hook.current.toggle());
    assert.equal(hook.current.error, 'Unable to verify saved status. Refresh the page to retry.');
    assert.equal(changes, 0);
  } finally {
    await hook.close();
  }
});

test('local storage values load, persist and change with the selected key', async () => {
  localStorage.clear();
  localStorage.setItem('first', JSON.stringify(4));
  localStorage.setItem('second', JSON.stringify(9));
  const { useLocalStorage } = loadHook('src/hooks/useLocalStorage.ts');
  const hook = renderHook(({ keyName }) => useLocalStorage(keyName, 0), { keyName: 'first' });
  try {
    await hook.render();
    assert.equal(hook.current[0], 4);
    await act(async () => hook.current[1]((value) => value + 1));
    assert.equal(hook.current[0], 5);
    assert.equal(localStorage.getItem('first'), '5');
    await hook.render({ keyName: 'second' });
    assert.equal(hook.current[0], 9);
    await hook.render({ keyName: 'missing' });
    assert.equal(hook.current[0], 9);
  } finally {
    await hook.close();
    localStorage.clear();
  }
});

test('saved-item hooks stay synchronized and handle successive toggles', async () => {
  localStorage.clear();
  const { useSavedItems } = loadHook('src/hooks/useDashboard.ts', {
    '@/contexts/AuthContext': { useAuth: () => ({}) },
    'next/navigation': { useRouter: () => ({}) },
  });
  const first = renderHook(useSavedItems);
  const second = renderHook(useSavedItems);
  try {
    await first.render();
    await second.render();
    await act(async () => {
      first.current.toggleSave('one');
      first.current.toggleSave('two');
    });
    assert.deepEqual(first.current.savedItems, ['one', 'two']);
    assert.deepEqual(second.current.savedItems, ['one', 'two']);
    await act(async () => second.current.toggleSave('one'));
    assert.deepEqual(first.current.savedItems, ['two']);
  } finally {
    await first.close();
    await second.close();
    localStorage.clear();
  }
});

test('saved-resource page retries failures and ignores results from an obsolete filter', async () => {
  const requests = [];
  const wrapper = ({ children }) => React.createElement(React.Fragment, null, children);
  const { default: Page } = loadHook('src/app/dashboard/saved-listings/page.tsx', {
    'framer-motion': { motion: { div: wrapper } },
    'lucide-react': { RefreshCw: () => null },
    '@/components/auth/ProtectedRoute': { ProtectedRoute: wrapper },
    '@/components/dashboard': {
      EmptyState: ({ title }) => React.createElement('p', null, title),
      SavedItemCard: ({ item }) => React.createElement('p', null, item.title),
    },
    '@/services/api/dashboard.service': {
      dashboardService: {
        getSavedResources: (filter) =>
          new Promise((resolve, reject) => requests.push({ filter, resolve, reject })),
      },
    },
    '@/services/api/saved-resource.service': {
      savedListingService: {},
      savedRoommateService: {},
    },
    '@/services/api/marketplace.service': { marketplaceService: {} },
  });
  const element = document.createElement('div');
  document.body.appendChild(element);
  const root = createRoot(element);
  const response = (title) => ({
    counts: { listings: 1, products: 0, roommates: 0, total: 1 },
    pagination: { page: 1, pages: 1, total: 1 },
    data: [
      {
        id: 'one',
        type: 'lease',
        title,
        image: null,
        price: 1,
        location: 'Local',
        savedAt: '2026-01-01T00:00:00Z',
      },
    ],
  });
  const click = async (label) => {
    const button = [...element.querySelectorAll('button')].find((item) =>
      item.textContent.startsWith(label)
    );
    assert.ok(button, `Missing button ${label}`);
    await act(async () => button.click());
  };
  try {
    await act(async () => root.render(React.createElement(Page)));
    assert.match(element.textContent, /Loading saved resources/);
    await act(async () => requests[0].reject(new Error('Synthetic failure')));
    assert.match(element.textContent, /Synthetic failure/);
    await click('Retry');
    assert.match(element.textContent, /Loading saved resources/);
    await act(async () => requests[1].resolve(response('Original item')));
    assert.match(element.textContent, /Original item/);
    await click('Products');
    await click('Properties');
    assert.equal(requests[2].filter, 'product');
    assert.equal(requests[3].filter, 'lease');
    await act(async () => requests[2].resolve(response('Obsolete item')));
    assert.doesNotMatch(element.textContent, /Obsolete item|Original item/);
    await act(async () => requests[3].resolve(response('Current item')));
    assert.match(element.textContent, /Current item/);
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});
