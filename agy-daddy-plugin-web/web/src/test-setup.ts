import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll } from 'vitest';
import { ensureLocaleLoaded } from './i18n';

beforeAll(async () => {
  await ensureLocaleLoaded('zh-CN');
});

afterEach(() => {
  cleanup();
});
