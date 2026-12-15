const { defineConfig } = require('@playwright/test')
const url = process.env.DESK_TEST_URL
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url || '') || !process.env.DESK_TEST_PROOF) {
  throw new Error('Launch with run.py to provision an isolated test host')
}

module.exports = defineConfig({
  testDir: __dirname,
  workers: 1,
  failOnFlakyTests: true,
  retries: 0,
  timeout: 120000,
  expect: { timeout: 15000 },
  forbidOnly: true,
  reporter: 'list',
  use: {
    baseURL: url,
    viewport: { width: 1600, height: 1200 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
})
