/**
 * Post-processes compiled Tailwind CSS v4 stylesheets so they render cleanly on
 * older Smart TV Chromium engines (LG webOS 4–24: Chromium 53–108, and older
 * Android TV WebViews).
 *
 * Key fixes applied:
 * 1. Unwraps `@layer <name> { ... }` blocks (unsupported in Chromium < 99,
 *    which caused webOS 4/5/6/22/23 to discard the entire Tailwind stylesheet).
 * 2. Unwraps Tailwind v4's Safari/Firefox-only `@supports` guard around the
 *    `*,:before,:after { --tw-*: ... }` defaults so custom properties initialize
 *    on Chromium < 85 (which lacks `@property`).
 * 3. Lowers standalone `translate:`, `scale:`, `rotate:` properties (Chromium 104+)
 *    to standard `transform: translate(...) rotate(...) scale(...)` with unitless scales.
 * 4. Lowers `inset-inline` / `inset-block` (Chromium 87+) to left/right/top/bottom.
 * 5. Adds `vh` fallbacks before `dvh`/`svh`/`lvh` (Chromium 108+) and `hidden`
 *    fallbacks before `overflow*: clip` (Chromium 90+).
 * 6. Converts 4-digit/8-digit hex alpha colors to `rgba(...)` for Chromium < 62.
 * 7. Simplifies `:where(...)` / `:is(:where(.group):hover ...)` (Chromium 88+).
 * 8. Adds `:focus-within` fallback for `:has(>button:focus-visible)` (Chromium 105+)
 *    and optional `:focus` fallback for `:focus-visible` (Chromium 86+) on TV builds.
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
    // Skip comments verbatim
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
        // Scan until '{' or ';'
        let j = i + 6;
        while (j < css.length && css[j] !== '{' && css[j] !== ';') {
          j++;
        }
        if (css[j] === ';') {
          // Drop `@layer foo, bar;` statement
          i = j + 1;
          continue;
        }
        if (css[j] === '{') {
          const closeIdx = findMatchingBrace(css, j);
          if (closeIdx !== -1) {
            const inner = css.slice(j + 1, closeIdx);
            // Recursively unwrap any nested @layer blocks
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
 * Converts 4-digit `#rgba` and 8-digit `#rrggbbaa` hex colors in declaration
 * values to `rgba(r, g, b, a)` for Chromium < 62 (webOS 4).
 */
export function convertHexAlphaColors(css) {
  // Match hex alpha literals that follow CSS property value delimiters (`:`, `,`, space, `(`)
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

  // 1. Convert Tailwind v4 percentage scale variables (`--tw-scale-x: 105%`) to unitless (`1.05`)
  //    so they work inside standard `transform: scale(...)`.
  out = out.replace(
    /(--tw-scale-[xyz]\s*:\s*)(\d+(?:\.\d+)?)%/g,
    (_m, prop, pct) => `${prop}${Number((parseFloat(pct) / 100).toFixed(4))}`
  );

  // 2. Replace `translate: var(--tw-translate-x) var(--tw-translate-y)` (with optional Z)
  out = out.replace(
    /(^|[{;]\s*)translate\s*:\s*var\(--tw-translate-x\)\s+var\(--tw-translate-y\)(?:\s+var\(--tw-translate-z\))?/g,
    `$1transform:${COMPAT_TRANSFORM_VALUE}`
  );

  // 3. Replace `scale: var(--tw-scale-x) var(--tw-scale-y)` (with optional Z)
  out = out.replace(
    /(^|[{;]\s*)scale\s*:\s*var\(--tw-scale-x\)\s+var\(--tw-scale-y\)(?:\s+var\(--tw-scale-z\))?/g,
    `$1transform:${COMPAT_TRANSFORM_VALUE}`
  );

  // 4. Replace direct `scale: <num>` (e.g. `scale: 1.03` or `scale: 110%`)
  out = out.replace(
    /(^|[{;]\s*)scale\s*:\s*(\d+(?:\.\d+)?)(%)?(?=[;}])/g,
    (_m, sep, num, isPct) => {
      const val = isPct ? Number((parseFloat(num) / 100).toFixed(4)) : num;
      return `${sep}--tw-scale-x:${val};--tw-scale-y:${val};transform:${COMPAT_TRANSFORM_VALUE}`;
    }
  );

  // 5. Replace direct `rotate: <angle>` (e.g. `rotate: 180deg`)
  out = out.replace(
    /(^|[{;]\s*)rotate\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, angle) =>
      `${sep}--tw-rotate-compat:${angle.trim()};transform:${COMPAT_TRANSFORM_VALUE}`
  );

  // 6. Prepend default transform custom property values so translate/rotate/scale always compose
  const initRule =
    '*,:before,:after{--tw-translate-x:0px;--tw-translate-y:0px;--tw-rotate-compat:0deg;--tw-scale-x:1;--tw-scale-y:1;}';
  return initRule + out;
}

/**
 * Lowers `inset-inline` / `inset-block`, `dvh` units, and `overflow*: clip`.
 */
export function lowerLegacyDeclarations(css) {
  let out = css;

  // inset-inline: X -> left: X; right: X
  out = out.replace(
    /(^|[{;]\s*)inset-inline\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}left:${val};right:${val}`
  );

  // inset-block: X -> top: X; bottom: X
  out = out.replace(
    /(^|[{;]\s*)inset-block\s*:\s*([^;{}]+)(?=[;}])/g,
    (_m, sep, val) => `${sep}top:${val};bottom:${val}`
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
 * Simplifies `:where(...)`, `:is(:where(.group):hover ...)`, `:has(>button:focus-visible)`,
 * and optionally adds `:focus` fallbacks for `:focus-visible` (Chromium < 86).
 */
export function lowerLegacySelectors(css, { legacyFocusFallback = true } = {}) {
  let out = css;

  // 1. Tailwind v4 group-hover pattern: `:is(:where(.group):hover .group-hover\:foo)` -> `.group:hover .group-hover\:foo`
  out = out.replace(/:is\(:where\(\.group\):hover\s+([^)]+)\)/g, '.group:hover $1');

  // 2. Tailwind v4 space-y / space-x pattern: `:where(.space-y-8>:not(:last-child))` -> `.space-y-8>:not(:last-child)`
  out = out.replace(/:where\((\.space-[xy]-[^)]+>:not\(:last-child\))\)/g, '$1');

  // 3. Simple Preflight `:where(...)` selectors
  out = out.replace(/abbr:where\(\[title\]\)/g, 'abbr[title]');
  out = out.replace(/\[hidden\]:where\(:not\(\[hidden=until-found\]\)\)/g, '[hidden]:not([hidden=until-found])');
  out = out.replace(
    /input:where\(\[type=button\],\[type=reset\],\[type=submit\]\)/g,
    'input[type=button],input[type=reset],input[type=submit]'
  );

  // 4. Replace `article:has(> button:focus-visible)` / `article:has(>button:focus-visible)`
  //    with `article:focus-within` (supported since Chromium 60)
  out = out.replace(/article:has\(\s*>\s*button:focus-visible\s*\)/g, 'article:focus-within');

  // 5. On dedicated TV builds (webOS 4/5/6 = Chromium 53/68/79), `:focus-visible` is unsupported
  //    (added in Chromium 86). Converting `:focus-visible` to `:focus` guarantees the yellow
  //    D-Pad focus ring renders on every TV model.
  if (legacyFocusFallback) {
    out = out.replace(/:focus-visible\b/g, ':focus');
  }

  return out;
}

/**
 * Full CSS compatibility pipeline for legacy Smart TV Chromium engines.
 */
export function transformCssForLegacyTv(css, options = {}) {
  const { legacyFocusFallback = true } = options;
  let out = unwrapCssLayers(css);
  out = unwrapTailwindPropertiesFallback(out);
  out = convertHexAlphaColors(out);
  out = lowerLegacyDeclarations(out);
  out = lowerStandaloneTransforms(out);
  out = lowerLegacySelectors(out, { legacyFocusFallback });
  return out;
}
