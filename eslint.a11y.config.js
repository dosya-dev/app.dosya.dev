// Accessibility gate for the app (ported from apps/desktop/eslint.config.js):
// eslint-plugin-jsx-a11y's recommended rules, one local rule, and nothing
// else. This is deliberately not a style or correctness lint (that is
// eslint.config.js); run it with `npm run lint:a11y`.
import tseslint from 'typescript-eslint'
import jsxA11y from 'eslint-plugin-jsx-a11y'

// The source carries `eslint-disable react-hooks/...` comments for the main
// lint. ESLint errors on a disable comment for a rule it has never heard of,
// so register the names (never enabled) instead of pulling in the plugin.
const stubRule = { meta: { schema: false }, create: () => ({}) }
const reactHooksStub = {
  rules: { 'exhaustive-deps': stubRule, 'rules-of-hooks': stubRule, 'set-state-in-effect': stubRule, refs: stubRule, purity: stubRule, immutability: stubRule },
}
const reactRefreshStub = { rules: { 'only-export-components': stubRule } }

/** Does this JSX child (or anything under it) put text in the element? */
function hasText(node) {
  if (node.type === 'JSXText') return node.value.trim() !== ''
  if (node.type === 'JSXExpressionContainer') return node.expression.type !== 'JSXEmptyExpression'
  if (node.type === 'JSXElement' || node.type === 'JSXFragment') return node.children.some(hasText)
  return false
}

/**
 * `<Button size="icon…">` draws only an icon, so it needs a name: aria-label
 * or aria-labelledby, or text in its children (an sr-only span). A title
 * alone is not a dependable name. The same check as a TypeScript constraint
 * would break other screens' compile, so it lives here.
 */
const iconButtonName = {
  meta: { type: 'problem', schema: [], messages: { missing: 'An icon-only Button needs aria-label or aria-labelledby.' } },
  create(context) {
    return {
      JSXElement(node) {
        const open = node.openingElement
        if (open.name.type !== 'JSXIdentifier' || open.name.name !== 'Button') return
        // A Button passed as another component's render prop gets its children there.
        if (node.parent?.type === 'JSXExpressionContainer' && node.parent.parent?.type === 'JSXAttribute') return
        let icon = false
        for (const attr of open.attributes) {
          if (attr.type === 'JSXSpreadAttribute') return
          const name = attr.name.name
          if (name === 'aria-label' || name === 'aria-labelledby') return
          if (name === 'size' && attr.value?.type === 'Literal' && String(attr.value.value).startsWith('icon')) icon = true
        }
        if (icon && !node.children.some(hasText)) context.report({ node: open, messageId: 'missing' })
      },
    }
  },
}

/**
 * jsx-a11y/anchor-has-content, minus one false positive: base-ui's
 * `<Button render={<a href=… />}>` hands the Button's children to the
 * anchor, so an empty <a> passed as a render prop is not empty at all.
 */
const anchorHasContent = {
  meta: { type: 'problem', schema: [], messages: { empty: 'Anchors must have content and the content must be accessible by a screen reader.' } },
  create(context) {
    return {
      JSXElement(node) {
        const open = node.openingElement
        if (open.name.type !== 'JSXIdentifier' || open.name.name !== 'a') return
        if (node.parent?.type === 'JSXExpressionContainer' && node.parent.parent?.type === 'JSXAttribute') return
        for (const attr of open.attributes) {
          if (attr.type === 'JSXSpreadAttribute') return
          if (['aria-label', 'aria-labelledby', 'title', 'children', 'dangerouslySetInnerHTML'].includes(attr.name.name)) return
        }
        if (!node.children.some(hasText) && !node.children.some((c) => c.type === 'JSXElement')) context.report({ node: open, messageId: 'empty' })
      },
    }
  },
}

export default [
  {
    files: ['src/**/*.tsx'],
    // components/demo is a vendored copy of the marketing site's demos
    // (scripts/vendor-demos.mjs); fixes belong in the source, not here.
    ignores: ['**/*.test.tsx', 'src/components/demo/**'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    linterOptions: {
      // Other tools' disable comments (react-hooks etc.) are not ours to judge.
      reportUnusedDisableDirectives: 'off',
    },
    plugins: {
      'jsx-a11y': jsxA11y,
      'react-hooks': reactHooksStub,
      'react-refresh': reactRefreshStub,
      local: { rules: { 'icon-button-name': iconButtonName, 'anchor-has-content': anchorHasContent } },
    },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      // Every autoFocus in the app moves focus into something the user just
      // opened: a dialog's first field, an inline rename box, a one-step
      // code field. That is the WAI-ARIA dialog pattern, not the page-load
      // focus theft this rule was written for.
      'jsx-a11y/no-autofocus': 'off',
      // Option rows wrap their control in a label whose text sits a few
      // elements deep, under an icon row and a description. The default
      // depth of 2 cannot see it.
      'jsx-a11y/label-has-associated-control': ['error', { depth: 4 }],
      'jsx-a11y/anchor-has-content': 'off',
      'local/anchor-has-content': 'error',
      'local/icon-button-name': 'error',
    },
  },
]
