// Dua project: "sit" (System Integration Testing) dan "e2e" (End-to-End Testing)
const { defineConfig, devices } = require('@playwright/test')
const cfg = require('./config')

// Nama suite diambil dari --project supaya laporan SIT dan E2E tersimpan terpisah
const suite = process.env.SUITE || (process.argv.join(' ').match(/--project[= ](\w+)/) || [])[1] || 'semua'
process.env.SUITE = suite
const use = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1366, height: 768 },
  baseURL: cfg.WEB,
  locale: 'id-ID',
  timezoneId: 'Asia/Jakarta',
  screenshot: 'only-on-failure',
  trace: 'retain-on-failure',
}
// Opsional: PW_CHANNEL=chrome memakai Google Chrome yang sudah terpasang
if (process.env.PW_CHANNEL) use.channel = process.env.PW_CHANNEL
if (process.env.PW_EXECUTABLE) use.launchOptions = { executablePath: process.env.PW_EXECUTABLE }

module.exports = defineConfig({
  timeout: 45000,
  expect: { timeout: 10000 },
  workers: 1, // semua skenario memakai satu database test
  retries: 0,
  outputDir: `reports/${suite}-artifacts`,
  reporter: [['list'], ['html', { outputFolder: `reports/${suite}-html`, open: 'never' }], ['json', { outputFile: `reports/${suite}.json` }]],
  use,
  projects: [
    { name: 'sit', testDir: './sit' },
    { name: 'e2e', testDir: './e2e' },
  ],
})
