import test from 'node:test';
import assert from 'node:assert/strict';
import { importSourcesFromText } from '../src/sourceImport.ts';

test('TXT/CSV import reports valid, duplicate and invalid rows without dropping invalids (AT-004)', () => {
  const content = `
# Comment line should be ignored
https://www.youtube.com/watch?v=dQw4w9WgXcQ
https://youtu.be/dQw4w9WgXcQ
https://invalid-domain.com/video/123
not a url at all
https://www.youtube.com/watch?v=9bZkp7q19f0, "Music Video", 12345
https://www.youtube.com/watch?v=dQw4w9WgXcQ
`;

  const result = importSourcesFromText(content);
  assert.equal(result.valid.length, 2);
  assert.equal(result.valid[0].videoId, 'dQw4w9WgXcQ');
  assert.equal(result.valid[1].videoId, '9bZkp7q19f0');

  // Duplicates: line 4 (youtu.be duplicate of line 3) and line 8 (watch duplicate of line 3)
  assert.equal(result.duplicates.length, 2);
  assert.equal(result.duplicates[0].lineNumber, 4);
  assert.equal(result.duplicates[1].lineNumber, 8);

  // Invalids: line 5 (invalid domain) and line 6 (not a url)
  assert.equal(result.invalid.length, 2);
  assert.equal(result.invalid[0].lineNumber, 5);
  assert.equal(result.invalid[1].lineNumber, 6);
  assert.ok(result.invalid[0].raw.includes('invalid-domain.com'));
});
