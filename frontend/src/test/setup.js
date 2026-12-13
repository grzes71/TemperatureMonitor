// Extend vitest's expect with @testing-library/jest-dom matchers
import * as matchers from '@testing-library/jest-dom/matchers';

// When globals:true, expect is available on globalThis
expect.extend(matchers);

