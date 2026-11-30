import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,       // integration tests share one test database
    env: {
      NODE_ENV: 'test',
      DB_NAME: 'dailyhomecare_test',
      OTP_DEV_MODE: 'true',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123',
      OTP_PEPPER: 'test-pepper-test-pepper',
    },
  },
});
