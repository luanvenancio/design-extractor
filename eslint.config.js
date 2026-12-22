export default [
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error',
        { selector: 'FunctionDeclaration[async=true]', message: 'core/ functions must be synchronous' },
        { selector: 'ArrowFunctionExpression[async=true]', message: 'core/ functions must be synchronous' },
      ],
      'no-throw-literal': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': ['error', {
        patterns: [
          { group:['*/infra/*', '@infra/*'], message: 'core/ cannot import from infra/' },
          { group: ['*/app/*', '@app/*'], message: 'core/ cannot import from app/' },
          { group:['pg', 'prisma', '@prisma/*', 'axios', 'node-fetch', 'undici', 'playwright', '@xenova/transformers'],
            message: 'IO libraries are forbidden in core/' },
        ]
      }],
    }
  },
  {
    files: ['src/infra/**/*.ts'],
    rules: {
      'no-restricted-imports':['error', {
        patterns: [{ group: ['*/app/*', '@app/*'], message: 'infra/ cannot import from app/' }]
      }],
    }
  },
]