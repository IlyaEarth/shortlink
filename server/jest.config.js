/** @type {import('jest').Config} */
export default {
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': ['@swc/jest', { sourceMaps: 'inline' }],
  },
  moduleNameMapper: {
    // наши импорты с .js (NodeNext) -> .ts при тестах
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
};
