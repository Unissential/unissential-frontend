const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

const pagePath = path.join(__dirname, '..', 'src', 'app', 'verify-email', 'page.tsx');
let token = null;
const pageModule = new Module(pagePath, module);
pageModule.filename = pagePath;
pageModule.paths = Module._nodeModulePaths(path.dirname(pagePath));
const wrapper = ({ children }) => React.createElement(React.Fragment, null, children);
pageModule.require = (id) => {
  if (id === 'next/navigation') return { useSearchParams: () => ({ get: () => token }) };
  if (id === 'next/link') return wrapper;
  if (id === 'framer-motion') return { motion: { div: wrapper, p: wrapper } };
  if (id === 'lucide-react')
    return { CheckCircle: () => null, XCircle: () => null, Loader: () => null };
  if (id === '@/contexts/AuthContext')
    return { useAuth: () => ({ verifyEmail: async () => ({}) }) };
  if (id === '@/contexts/ToastContext') return { useToast: () => ({ addToast: () => {} }) };
  return require(id);
};
pageModule._compile(
  ts.transpileModule(fs.readFileSync(pagePath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText,
  pagePath
);
const VerifyEmailPage = pageModule.exports.default;

test('missing verification token immediately displays the recovery message', () => {
  token = null;
  const html = renderToStaticMarkup(React.createElement(VerifyEmailPage));
  assert.match(html, /Verification Failed/);
  assert.match(html, /No verification token provided/);
  assert.match(html, /Return to signup/);
});

test('a verification token initially displays the loading state', () => {
  token = 'synthetic-token';
  const html = renderToStaticMarkup(React.createElement(VerifyEmailPage));
  assert.match(html, /Verifying Email/);
  assert.doesNotMatch(html, /No verification token provided/);
});
