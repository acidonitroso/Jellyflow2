import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFlexGapFallbacks,
  buildWebOSTvScaleCss,
  convertHexAlphaColors,
  lowerLegacyDeclarations,
  lowerLegacySelectors,
  lowerStandaloneTransforms,
  simplifySpacingAndNestedCalcs,
  transformCssForLegacyTv,
  unwrapCssLayers,
  unwrapTailwindPropertiesFallback,
} from './compat-css.mjs';

test('unwrapCssLayers removes @layer wrappers while keeping cascade order', () => {
  const input =
    '@layer theme, base, utilities;@layer theme{:root{--c:#fff}}@layer utilities{.flex{display:flex}@media (min-width:40rem){.sm\\:flex{display:flex}}}';
  const output = unwrapCssLayers(input);
  assert.equal(output.includes('@layer'), false);
  assert.equal(
    output,
    ':root{--c:#fff}.flex{display:flex}@media (min-width:40rem){.sm\\:flex{display:flex}}'
  );
});

test('unwrapTailwindPropertiesFallback exposes --tw-* defaults to Chromium < 85', () => {
  const input =
    '@supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) or ((-moz-orient:inline) and (not (color:rgb(from red r g b)))){*,:before,:after{--tw-translate-x:0;--tw-shadow:0 0 #0000}}';
  const output = unwrapTailwindPropertiesFallback(input);
  assert.equal(output.includes('@supports'), false);
  assert.equal(output, '*,:before,:after{--tw-translate-x:0;--tw-shadow:0 0 #0000}');
});

test('simplifySpacingAndNestedCalcs converts spacing calcs to clean rem values', () => {
  const input =
    '.px-4{padding-inline:calc(var(--spacing) * 4)}.gap-1{gap:var(--spacing)}.-translate-y-1\\/2{--tw-translate-y:calc(calc(1 / 2 * 100%) * -1)}';
  const output = simplifySpacingAndNestedCalcs(input);
  assert.match(output, /padding-inline:1rem/);
  assert.match(output, /gap:0\.25rem/);
  assert.match(output, /--tw-translate-y:-50%/);
});

test('convertHexAlphaColors converts 4-digit and 8-digit hex colors to rgba()', () => {
  const input = '.a{background-color:#000000bf;border-color:#fff3;color:#facc15}';
  const output = convertHexAlphaColors(input);
  assert.match(output, /background-color:rgba\(0,0,0,0\.749\)/);
  assert.match(output, /border-color:rgba\(255,255,255,0\.2\)/);
  assert.match(output, /color:#facc15/);
});

test('lowerStandaloneTransforms converts translate/scale/rotate to transform with unitless scales', () => {
  const input =
    '.-translate-y-full{--tw-translate-y:-100%;translate:var(--tw-translate-x) var(--tw-translate-y)}.scale-105{--tw-scale-x:105%;--tw-scale-y:105%;scale:var(--tw-scale-x) var(--tw-scale-y)}.rotate-180{rotate:180deg}';
  const output = lowerStandaloneTransforms(input);
  assert.equal(/(?:^|[{;])\s*(?:translate|scale|rotate)\s*:/.test(output), false);
  assert.match(output, /--tw-scale-x:1\.05;/);
  assert.match(output, /--tw-rotate-compat:180deg;transform:translate\(/);
  assert.match(output, /--tw-translate-y:-100%;transform:translate\(/);
});

test('lowerLegacyDeclarations lowers logical padding/margin/inset, grid-gap, dvh, and clip', () => {
  const input =
    '.box{padding-inline:1rem;padding-block:0.5rem;margin-inline:0.5rem;inset-inline:12px;gap:0.75rem;height:100dvh;overflow-x:clip}';
  const output = lowerLegacyDeclarations(input);
  assert.match(output, /padding-left:1rem;padding-right:1rem/);
  assert.match(output, /padding-top:0\.5rem;padding-bottom:0\.5rem/);
  assert.match(output, /margin-left:0\.5rem;margin-right:0\.5rem/);
  assert.match(output, /left:12px;right:12px/);
  assert.match(output, /grid-gap:0\.75rem;gap:0\.75rem/);
  assert.match(output, /height:100vh;height:100dvh/);
  assert.match(output, /overflow-x:hidden;overflow-x:clip/);
});

test('buildFlexGapFallbacks emits .no-flex-gap spacing for base and responsive gap classes', () => {
  const input = '.gap-2\\.5{grid-gap:0.625rem;gap:0.625rem}.sm\\:gap-7{grid-gap:1.75rem;gap:1.75rem}';
  const out = buildFlexGapFallbacks(input);
  assert.match(out, /\.no-flex-gap \.flex\.gap-2\\\.5:not\(\.flex-col\):not\(\.justify-between\)>\*\+\*.*margin-left:0\.625rem/);
  assert.match(out, /\.no-flex-gap \.flex\.flex-col\.gap-2\\\.5>\*\+\*\{margin-left:0;margin-top:0\.625rem;\}/);
  assert.match(out, /@media \(min-width:40rem\).*\.sm\\:gap-7.*margin-left:1\.75rem/);
});

test('lowerLegacySelectors simplifies :where, group-hover :is, :has, and :focus-visible', () => {
  const input =
    ':where(.space-y-8>:not(:last-child)){margin-bottom:2rem}:is(:where(.group):hover .group-hover\\:opacity-100){opacity:1}article:has(>button:focus-visible){border-color:#facc15}button:focus-visible{outline:2px solid #facc15}';
  const output = lowerLegacySelectors(input, { legacyFocusFallback: true });
  assert.equal(output.includes(':where('), false);
  assert.equal(output.includes(':is('), false);
  assert.equal(output.includes(':has('), false);
  assert.equal(output.includes(':focus-visible'), false);
  assert.match(output, /\.space-y-8>:not\(:last-child\)/);
  assert.match(output, /\.group:hover \.group-hover\\:opacity-100/);
  assert.match(output, /article:focus-within/);
  assert.match(output, /button:focus\{outline:2px solid #facc15\}/);
});

test('transformCssForLegacyTv with tvScale emits 10-foot scaling and zero legacy hazards', () => {
  const sample =
    '@layer properties{@supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) or ((-moz-orient:inline) and (not (color:rgb(from red r g b)))){*,:before,:after{--tw-translate-x:0}}}@layer utilities{.px-4{padding-inline:calc(var(--spacing) * 4)}.gap-2{gap:calc(var(--spacing) * 2)}.bg-black\\/75{background-color:#000000bf}}';
  const output = transformCssForLegacyTv(sample, { legacyFocusFallback: true, tvScale: true });
  assert.equal(output.includes('@layer'), false);
  assert.equal(output.includes('padding-inline'), false);
  assert.match(output, /padding-left:1rem;padding-right:1rem/);
  assert.match(output, /\.no-flex-gap \.flex\.gap-2/);
  assert.match(output, /html\{font-size:21px;\}/);
  assert.match(output, /\.max-w-\\\[1440px\\\]\{max-width:1820px;\}/);
  assert.equal(buildWebOSTvScaleCss().includes('1820px'), true);
});
