// Extend vitest's expect with @testing-library/jest-dom matchers
import * as matchers from '@testing-library/jest-dom/matchers';

// When globals:true, expect is available on globalThis
// eslint-disable-next-line no-undef
expect.extend(matchers);

