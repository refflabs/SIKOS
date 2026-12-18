module.exports = {
  rootDir: '..', // supaya kode SIKOS di luar folder testing ikut terhitung coverage-nya
  testEnvironment: 'node',
  testMatch: ['<rootDir>/testing/unit/**/*.test.js'],
  testPathIgnorePatterns: ['/node_modules/'],
  modulePathIgnorePatterns: ['<rootDir>/Front/Backend', '<rootDir>/Front/package.json', '<rootDir>/Front/realtime-server', '<rootDir>/Backend'],
  transform: {},
  testTimeout: 30000,
  maxWorkers: 1, // semua file memakai satu database test
  testSequencer: '<rootDir>/testing/helpers/urut.js',
  verbose: true,
  coverageProvider: 'v8',
  coverageDirectory: '<rootDir>/testing/reports/coverage',
  coverageReporters: ['text', 'html', 'json-summary'],
  collectCoverageFrom: [
    'Front/Front/src/api/roomUtils.js',
    'realtime-server/src/events.js',
    'realtime-server/src/http/broadcast.js',
    'realtime-server/src/auth/verifyToken.js',
    'realtime-server/src/socket/middleware.js',
    'realtime-server/src/socket/chatStore.js',
  ],
}
