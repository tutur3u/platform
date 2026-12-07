import { describe, expect, it } from 'vitest';
import { computeAccessibleLabelStyles } from '../label-colors';

describe('label-colors', () => {
  describe('computeAccessibleLabelStyles', () => {
    describe('color name inputs', () => {
      it('should be case-insensitive for color names', () => {
        const result1 = computeAccessibleLabelStyles('RED');
        const result2 = computeAccessibleLabelStyles('Red');
        const result3 = computeAccessibleLabelStyles('red');
        expect(result1?.bg).toBe(result2?.bg);
        expect(result2?.bg).toBe(result3?.bg);
      });
    });

    describe('invalid inputs', () => {
      it('should return null for undefined or null', () => {
        expect(computeAccessibleLabelStyles(undefined)).toBeNull();
        expect(computeAccessibleLabelStyles(null)).toBeNull();
      });
    });
  });
});
