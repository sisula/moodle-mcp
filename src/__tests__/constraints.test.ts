import { describe, it, expect } from 'vitest';
import { ConstraintEngine } from '../constraints/engine.js';
import { ConstraintError } from '../domain/errors.js';

describe('ConstraintEngine', () => {
  const engine = new ConstraintEngine();

  it('validates course contents params and rejects unknown keys', () => {
    expect(engine.validateGetCourseContents({ courseid: 42 })).toEqual({ courseid: 42 });
    expect(() => engine.validateGetCourseContents({ courseid: -1 })).toThrow(ConstraintError);
    expect(() =>
      engine.validateGetCourseContents({ courseid: 42, extra: 'nope' })
    ).toThrow(ConstraintError);
  });

  it('applies defaults for notifications and rejects out-of-range limits', () => {
    expect(engine.validateGetNotifications({})).toEqual({ limit: 20, offset: 0 });
    expect(() => engine.validateGetNotifications({ limit: 100 })).toThrow(ConstraintError);
  });

  it('validates Moodle wsfunction identifiers in callFunction', () => {
    expect(
      engine.validateCallFunction({
        wsfunction: 'core_course_get_contents',
        params: { courseid: 10 },
      })
    ).toEqual({
      wsfunction: 'core_course_get_contents',
      params: { courseid: 10 },
    });

    expect(() =>
      engine.validateCallFunction({ wsfunction: 'bad-func!' })
    ).toThrow(ConstraintError);
  });
});
