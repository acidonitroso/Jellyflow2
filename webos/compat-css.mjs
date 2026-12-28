/**
 * Post-processes compiled Tailwind CSS v4 stylesheets so they render cleanly on
 * older Smart TV Chromium engines (LG webOS 4–24: Chromium 53–108, and older
 * Android TV WebViews).
 *
 * Key fixes applied:
 * 1. Unwraps `@layer <name> { ... }` blocks (Chromium 99+ only).
 * 2. Unwraps Tailwind v4's Safari/Firefox-only `@supports` guard around the
 *    `*,:before,:after { --tw-*: ... }` defaults so custom properties initialize
 *    on Chromium < 85 (which lacks `@property`).
 * 3. Evaluates `calc(var(--spacing) * N)` to `${N * 0.25}rem` and simplifies
 *    nested `calc()` expressions so older Chromium parses every size reliably
 *    while preserving root `rem` scaling.
 * 4. Lowers logical properties `padding-inline`, `padding-block`, `margin-inline`,
 *    `margin-block`, `inset-inline`, `inset-block` (Chromium 87+ only) to physical
 *    left/right/top/bottom declarations.
 * 5. Lowers standalone `translate:`, `scale:`, `rotate:` properties (Chromium 104+)
 *    to standard `transform: translate(...) rotate(...) scale(...)` with unitless scales.
 * 6. Adds `vh` fallbacks before `dvh`/`svh`/`lvh` (Chromium 108+) and `hidden`
 *    fallbacks before `overflow*: clip` (Chromium 90+).
 * 7. Adds `grid-gap` fallback before `gap` (Chromium 57–65) AND `.no-flex-gap`
 *    child-margin fallbacks for Flexbox `gap` (unsupported in Chromium < 84,
 *    i.e. LG webOS 4, 5, and 6).
 * 8. Converts 4-digit/8-digit hex alpha colors to `rgba(...)` for Chromium < 62.
 * 9. Simplifies `:where(...)`, `:is(:where(.group):hover ...)`, `:has(>button:focus-visible)`,
 *    and optionally converts `:focus-visible` to `:focus` (Chromium < 86) on TV builds.
 * 10. Optionally appends 10-foot living-room TV proportional scaling (`tvScale: true`)
 *     for LG webOS 1280×720 and 1920×1080 displays.
 */

const COMPAT_TRANSFORM_VALUE =
  'translate(var(--tw-translate-x, 0px), var(--tw-translate-y, 0px)) rotate(var(--tw-rotate-compat, 0deg)) scale(var(--tw-scale-x, 1), var(--tw-scale-y, 1))';

/**
 * Finds the matching closing brace `}` for an opening `{` at `openIdx`,
 * skipping CSS strings and block comments.
 */
function findMatchingBrace(css, openIdx) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inComment = false;

  for (let i = openIdx; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Unwraps all `@layer name { ... }` blocks (preserving their cascade order)
 * and removes statement-only `@layer a, b, c;` declarations.
 */
export function unwrapCssLayers(css) {
  let result = '';
  let i = 0;

  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        result += css.slice(i);
        break;
      }
      result += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    if (css.startsWith('@layer', i) && (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1]))) {
      const afterKw = css[i + 6];
      if (!afterKw || /[\s{;]/.test(afterKw)) {
        let j = i + 6;
        while (j < css.length && css[j] !== '{' && css[j] !== ';') {
          j++;
        }
        if (css[j] === ';') {
          i = j + 1;
          continue;
        }
        if (css[j] === '{') {
          const closeIdx = findMatchingBrace(css, j);
          if (closeIdx !== -1) {
            const inner = css.slice(j + 1, closeIdx);
            result += unwrapCssLayers(inner);
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    result += css[i];
    i++;
  }

  return result;
}

/**
 * Unwraps Tailwind v4's Safari/Firefox `@supports` fallback block around
 * `*,:before,:after { --tw-translate-x: 0; ... }` so Chromium < 85 (which lacks
 * `@property`) still gets all `--tw-*` custom property defaults.
 */
export function unwrapTailwindPropertiesFallback(css) {
  let out = css;
  let searchFrom = 0;

  while (true) {
    const idx = out.indexOf('@supports', searchFrom);
    if (idx === -1) break;
    const braceIdx = out.indexOf('{', idx);
    if (braceIdx === -1) break;
    const cond = out.slice(idx, braceIdx);
    const closeIdx = findMatchingBrace(out, braceIdx);
    if (closeIdx === -1) break;

    if (cond.includes('-webkit-hyphens') && cond.includes('-moz-orient')) {
      const inner = out.slice(braceIdx + 1, closeIdx);
      out = out.slice(0, idx) + inner + out.slice(closeIdx + 1);
      searchFrom = idx + inner.length;
    } else {
      searchFrom = braceIdx + 1;
    }
  }

  return out;
}

/**
 * Resolves `calc(var(--spacing) * N)` to `${N * 0.25}rem`, standalone `var(--spacing)`
 * to `0.25rem`, and simplifies nested `calc()` expressions for older Chromium engines
 * while keeping every length in `rem` so TV root font scaling works automatically.
 */
export function simplifySpacingAndNestedCalcs(css) {
  let out = css;

  // 1. Evaluate `calc(var(--spacing) * N)` -> `${N * 0.25}rem`
  out = out.replace(
    /calc\(\s*var\(--spacing\)\s*\*\s*(-?(?:\d*\.\d+|\d+))\s*\)/g,
    (_m, factor) => `${Number((parseFloat(factor) * 0.25).toFixed(4))}rem`
  );

  // 2. Replace standalone `var(--spacing)` -> `0.25rem`
  out = out.replace(/var\(--spacing\)/g, '0.25rem');

  // 3. Simplify `calc(calc(1 / 2 * 100%) * -1)` -> `-50%` and `calc(1 / 2 * 100%)` -> `50%`
  out = out.replace(/calc\(\s*calc\(\s*1\s*\/\s*2\s*\*\s*100%\s*\)\s*\*\s*-1\s*\)/g, '-50%');
  out = out.replace(/calc\(\s*1\s*\/\s*2\s*\*\s*100%\s*\)/g, '50%');

  // 4. Simplify `.space-y-*` nested calcs (we never use `space-y-reverse`, so reverse is always 0)
  out = out.replace(
    /calc\(\s*([0-9.]+rem)\s*\*\s*var\(--tw-space-y-reverse\)\s*\)/g,
    '0px'
  );
  out = out.replace(
    /calc\(\s*([0-9.]+rem)\s*\*\s*calc\(\s*1\s*-\s*var\(--tw-space-y-reverse\)\s*\)\s*\)/g,
    '$1'
  );

  return out;
}

/**
 * Converts 4-digit `#rgba` and 8-digit `#rrggbbaa` hex colors in declaration
 * values to `rgba(r, g, b, a)` for Chromium < 62 (webOS 4).
 */
export function convertHexAlphaColors(css) {
  return css.replace(
    /([:,\s(])#([0-9a-fA-F]{8}|[0-9a-fA-F]{4})(?=[;,\s)}!])/g,
    (_full, prefix, hex) => {
      let r;
      let g;
      let b;
      let a;
      if (hex.length === 8) {
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
        a = parseInt(hex.slice(6, 8), 16) / 255;
      } else {
        r = parseInt(hex[0] + hex[0], 16);
        g = parseInt(hex[1] + hex[1], 16);
        b = parseInt(hex[2] + hex[2], 16);
        a = parseInt(hex[3] + hex[3], 16) / 255;
      }
      const alphaStr = a === 0 ? '0' : a === 1 ? '1' : Number(a.toFixed(4)).toString();
      return `${prefix}rgba(${r},${g},${b},${alphaStr})`;
    }
  );
}

/**
 * Lowers standalone `translate:`, `scale:`, `rotate:` properties (Chromium 104+)
 * into standard `transform: translate(...) rotate(...) scale(...)` declarations.
 */
export function lowerStandaloneTransforms(css) {
  let out = css;

  out = out.replace(
    /(--tw-scale-[xyz]\s*:\s*)(\d+(?:\.\d+)?)%/g,
    (_m, prop, pct) => `${prop}${Number((parseFloat(pct) / 100).toFixed(4))}`
  );

  out = out.replace(
    /(^|[{;]\s*)translate\s*:\s*var\(--tw-translate-x\)\s+var\(--tw-translate-y\)(?:\s+var\(--tw-translate-z\))?/g,
    `$1transform:${COMPAT_TRANSFORM_VALUE}`
  );

  out = out.replace(
    /(^|[{;]\s*)scale\s*:\s*var\(--tw-scale-x\)\s+var\(--tw-scale-y\)(?:\s+var\(--tw-scale-z\))?/g,
    `$1transform:${COMPAT_TRANSFORM_VALUE}`
  );

  out = out.replace(
    /(^|[{;]\s*)scale\s*:\s*(\d+(?:\.\d+)?)(%)?(?=[;}])/g,
    (_m, sep, num, isPct) => {
      const val = isPct ? Number((parseFloat(num) / 100).toFixed(4)) : num;
      return `${sep}--tw-scale-x:${val};--tw-scale-y:${val};transform:${COMPAT_TRANSFORM_VALUE}`;
    }
  );

  out = out.replace(
    /(^|[{;]\s*)rotate\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, angle) =>
      `${sep}--tw-rotate-compat:${angle.trim()};transform:${COMPAT_TRANSFORM_VALUE}`
  );

  const initRule =
    '*,:before,:after{--tw-translate-x:0px;--tw-translate-y:0px;--tw-rotate-compat:0deg;--tw-scale-x:1;--tw-scale-y:1;}';
  return initRule + out;
}

/**
 * Lowers logical properties (`padding-inline`, `padding-block`, `margin-inline`,
 * `margin-block`, `inset-inline`, `inset-block`), adds `grid-gap` before `gap`,
 * adds `vh` fallback before `dvh`/`svh`/`lvh`, and adds `hidden` fallback before `clip`.
 */
export function lowerLegacyDeclarations(css) {
  let out = css;

  // padding-inline / padding-block (Chromium < 87)
  out = out.replace(
    /(^|[{;]\s*)padding-inline\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}padding-left:${val};padding-right:${val}`
  );
  out = out.replace(
    /(^|[{;]\s*)padding-block\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}padding-top:${val};padding-bottom:${val}`
  );

  // margin-inline / margin-block (Chromium < 87)
  out = out.replace(
    /(^|[{;]\s*)margin-inline\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}margin-left:${val};margin-right:${val}`
  );
  out = out.replace(
    /(^|[{;]\s*)margin-block\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}margin-top:${val};margin-bottom:${val}`
  );

  // inset-inline / inset-block (Chromium < 87)
  out = out.replace(
    /(^|[{;]\s*)inset-inline\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}left:${val};right:${val}`
  );
  out = out.replace(
    /(^|[{;]\s*)inset-block\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}top:${val};bottom:${val}`
  );

  // Add `grid-gap` fallback before `gap` for Chromium 57–65
  out = out.replace(
    /(^|[{;]\s*)gap\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}grid-gap:${val};gap:${val}`
  );

  // Add `vh` fallback before `dvh` / `svh` / `lvh` (Chromium < 108)
  out = out.replace(
    /(^|[{;]\s*)([a-z-]+)\s*:\s*([^;{}]*\b\d+(?:\.\d+)?[dsl]vh[^;{}]*)(?=[;}])/g,
    (_m, sep, prop, val) => {
      const fallback = val.replace(/(\d+(?:\.\d+)?)[dsl]vh\b/g, '$1vh');
      return `${sep}${prop}:${fallback};${prop}:${val}`;
    }
  );

  // Add `hidden` fallback before `overflow(-x|-y): clip` (Chromium < 90)
  out = out.replace(
    /(^|[{;]\s*)(overflow(?:-[xy])?)\s*:\s*clip(?=[;}])/g,
    (_m, sep, prop) => `${sep}${prop}:hidden;${prop}:clip`
  );

  return out;
}

/**
 * Generates `.no-flex-gap` child-margin fallbacks for every Tailwind `.gap-*`
 * (and responsive `.sm:gap-*` / `.md:gap-*` / `.lg:gap-*`) utility in the stylesheet.
 * Active ONLY when the runtime feature test marks `html.no-flex-gap` (Chromium < 84,
 * i.e. LG webOS 4, 5, and 6). Never doubles spacing on Chromium 84+.
 */
export function buildFlexGapFallbacks(css) {
  const baseGaps = new Map();
  const responsiveGaps = {
    sm: new Map(),
    md: new Map(),
    lg: new Map(),
  };

  // Match Tailwind gap utility classes like `.gap-2\.5{...gap:0.625rem}` or `.sm\:gap-7{...gap:1.75rem}`
  const re = /\.(?:(sm|md|lg)\\:)?(gap-[0-9\\.-]+)\{[^}]*\bgap\s*:\s*([^;{}]+)[;}]/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const bp = m[1];
    const cls = m[2];
    const val = m[3].trim();
    if (bp && responsiveGaps[bp]) {
      responsiveGaps[bp].set(`${bp}\\:${cls}`, val);
    } else if (!bp) {
      baseGaps.set(cls, val);
    }
  }

  const lines = [];

  for (const [cls, val] of baseGaps.entries()) {
    // Horizontal flex / inline-flex containers (skip justify-between so centered headers stay exact)
    lines.push(
      `.no-flex-gap .flex.${cls}:not(.flex-col):not(.justify-between)>*+*,.no-flex-gap .inline-flex.${cls}:not(.flex-col):not(.justify-between)>*+*{margin-left:${val};}`
    );
    // Vertical flex-col containers
    lines.push(
      `.no-flex-gap .flex.flex-col.${cls}>*+*{margin-left:0;margin-top:${val};}`
    );
  }

  // Responsive breakpoint overrides (flex-col -> md:flex-row / lg:flex-row + sm/md/lg:gap-*)
  const bpMinWidths = {
    sm: '40rem',
    md: '48rem',
    lg: '64rem',
  };

  for (const bp of ['sm', 'md', 'lg']) {
    const bpRules = [];
    for (const [cls, val] of baseGaps.entries()) {
      // When a `flex-col` switches to `md:flex-row` or `lg:flex-row`, switch margin from top -> left
      bpRules.push(
        `.no-flex-gap .${bp}\\:flex-row.${cls}:not(.${bp}\\:justify-between):not(.justify-between)>*+*{margin-top:0;margin-left:${val};}`
      );
      bpRules.push(
        `.no-flex-gap .${bp}\\:flex-row.${bp}\\:justify-between.${cls}>*+*{margin-top:0;margin-left:0;}`
      );
    }
    for (const [cls, val] of responsiveGaps[bp].entries()) {
      bpRules.push(
        `.no-flex-gap .flex.${cls}:not(.flex-col):not(.justify-between)>*+*,.no-flex-gap .inline-flex.${cls}:not(.flex-col):not(.justify-between)>*+*{margin-left:${val};}`
      );
    }
    if (bpRules.length > 0) {
      lines.push(`@media (min-width:${bpMinWidths[bp]}){${bpRules.join('')}}`);
    }
  }

  return lines.join('');
}

/**
 * 10-foot living-room proportional scaling for LG webOS TV screens.
 * Because all Tailwind typography, padding, gaps, icons, and radii use `rem`,
 * increasing root `font-size` scales the entire UI harmoniously for couch viewing
 * while expanding the max container width to fill 1920×1080 TV screens nicely.
 */
export function buildWebOSTvScaleCss() {
  return [
    'html{font-size:18px;}',
    '@media (min-width:1600px){',
    'html{font-size:21px;}',
    '.max-w-\\[1440px\\]{max-width:1820px;}',
    'button:focus,a:focus,select:focus,input:focus{outline:3px solid #facc15;outline-offset:3px;}',
    'article:focus-within{border-color:#facc15;box-shadow:0 0 0 3px #facc15,0 14px 32px rgba(0,0,0,0.6);}',
    '}',
  ].join('');
}

/**
 * Simplifies `:where(...)`, `:is(:where(.group):hover ...)`, `:has(>button:focus-visible)`,
 * and optionally adds `:focus` fallbacks for `:focus-visible` (Chromium < 86).
 */
export function lowerLegacySelectors(css, { legacyFocusFallback = true } = {}) {
  let out = css;

  out = out.replace(/:is\(:where\(\.group\):hover\s+([^)]+)\)/g, '.group:hover $1');
  out = out.replace(/:where\((\.space-[xy]-[^)]+>:not\(:last-child\))\)/g, '$1');
  out = out.replace(/abbr:where\(\[title\]\)/g, 'abbr[title]');
  out = out.replace(/\[hidden\]:where\(:not\(\[hidden=until-found\]\)\)/g, '[hidden]:not([hidden=until-found])');
  out = out.replace(
    /input:where\(\[type=button\],\[type=reset\],\[type=submit\]\)/g,
    'input[type=button],input[type=reset],input[type=submit]'
  );

  out = out.replace(/article:has\(\s*>\s*button:focus-visible\s*\)/g, 'article:focus-within');

  if (legacyFocusFallback) {
    out = out.replace(/:focus-visible\b/g, ':focus');
  }

  return out;
}

/**
 * Full CSS compatibility pipeline for legacy Smart TV Chromium engines.
 */
export function transformCssForLegacyTv(css, options = {}) {
  const { legacyFocusFallback = true, tvScale = false } = options;
  let out = unwrapCssLayers(css);
  out = unwrapTailwindPropertiesFallback(out);
  out = simplifySpacingAndNestedCalcs(out);
  out = convertHexAlphaColors(out);
  out = lowerLegacyDeclarations(out);
  out = lowerStandaloneTransforms(out);
  out = lowerLegacySelectors(out, { legacyFocusFallback });
  out += buildFlexGapFallbacks(out);
  if (tvScale) {
    out += buildWebOSTvScaleCss();
  }
  return out;
}
