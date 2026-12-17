import antfu from '@antfu/eslint-config'

export default antfu({
    typescript: {
        overrides: {
            'ts/consistent-type-definitions': 'off',
        },
    },
    vue: true,
    node: true,
    yaml: false,
    stylistic: {
        indent: 4,
        quotes: 'single',
        semi: false,
    },
    rules: {
        'antfu/top-level-function': 'off',
        'antfu/reasonable-newline': 'off',
        'style/no-tabs': 'off',
        'style/no-mixed-spaces-and-tabs': 'off',
    },
}, {
    files: ['test/*.mjs'],
    rules: {
        'antfu/no-top-level-await': 'off',
        'no-console': ['error', { allow: ['log', 'warn', 'error'] }],
    },
}, {
    ignores: ['.vscode', 'dist', 'node_modules'],
})
