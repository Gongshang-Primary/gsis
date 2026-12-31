import suite from '../playwright.config.js';
export default {
  ...suite,
  testDir: '.',
  testMatch: '**/benchmark-suite.spec.js',
  workers: 1,
  retries: 0,
  timeout: 900000,
  webServer: {...suite.webServer,timeout:120000},
};
