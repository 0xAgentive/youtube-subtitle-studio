import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNotionUrl, fetchNotionDatabase } from '../src/notionParser.ts';

test('parseNotionUrl extracts UUIDs from notion.site, named pages, notion.so, and trailing slashes', () => {
  const direct = parseNotionUrl(
    'https://example.notion.site/0123456789abcdef0123456789abcdef?v=fedcba9876543210fedcba9876543210'
  );
  assert.equal(direct.siteBase, 'https://example.notion.site');
  assert.equal(direct.pageId, '01234567-89ab-cdef-0123-456789abcdef');
  assert.equal(direct.viewId, 'fedcba98-7654-3210-fedc-ba9876543210');

  const namedWithSlash = parseNotionUrl(
    'https://www.notion.so/workspace/Stream-Library-0123456789abcdef0123456789abcdef/?v=fedcba98-7654-3210-fedc-ba9876543210'
  );
  assert.equal(namedWithSlash.siteBase, 'https://www.notion.so');
  assert.equal(namedWithSlash.pageId, '01234567-89ab-cdef-0123-456789abcdef');
  assert.equal(namedWithSlash.viewId, 'fedcba98-7654-3210-fedc-ba9876543210');

  assert.throws(() => parseNotionUrl('https://example.notion.site/no-id-here'), /Invalid Notion URL/u);
});

test('fetchNotionDatabase parses schema, YouTube links, tags, dates, and handles empty video links', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const requests: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);

    if (url.endsWith('/api/v3/loadPageChunk')) {
      return new Response(
        JSON.stringify({
          recordMap: {
            collection: {
              'col-1': {
                value: {
                  value: {
                    schema: {
                      title: { name: 'Название', type: 'title' },
                      p_url: { name: 'Запись', type: 'url' },
                      p_date: { name: 'Дата', type: 'date' },
                      p_tags: {
                        name: 'Теги',
                        type: 'multi_select',
                        options: [
                          { value: 'AI', color: 'blue' },
                          { value: 'DeFi', color: 'green' },
                        ],
                      },
                      p_fmt: {
                        name: 'Формат',
                        type: 'select',
                        options: [{ value: 'Lecture', color: 'gray' }],
                      },
                      p_host: { name: 'Ведущий', type: 'text' },
                    },
                  },
                },
              },
            },
            collection_view: {
              'view-1': {},
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/api/v3/queryCollection')) {
      return new Response(
        JSON.stringify({
          result: {
            reducerResults: {
              collection_group_results: {
                blockIds: ['b1', 'b2', 'b3', 'b4'],
              },
            },
          },
          recordMap: {
            block: {
              b1: {
                value: {
                  id: 'b1',
                  properties: {
                    title: [['Old Stream']],
                    p_url: [['https://youtu.be/dQw4w9WgXcQ', [['a', 'https://youtu.be/dQw4w9WgXcQ']]]],
                    p_date: [['‣', [['d', { start_date: '2026-08-01' }]]]],
                    p_tags: [['AI, DeFi']],
                    p_fmt: [['Lecture']],
                    p_host: [['Alice']],
                  },
                },
              },
              b2: {
                value: {
                  id: 'b2',
                  properties: {
                    title: [['Newest Short']],
                    p_url: [['https://youtube.com/shorts/abcdefghijk']],
                    p_date: [['‣', [['d', { start_date: '2026-09-04' }]]]],
                    p_tags: [['AI']],
                    p_fmt: [['Lecture']],
                    p_host: [['Bob']],
                  },
                },
              },
              b3: {
                value: {
                  id: 'b3',
                  properties: {
                    title: [['No Video Row']],
                    p_url: [['https://example.com/not-youtube']],
                    p_date: [['‣', [['d', { start_date: '2026-08-15' }]]]],
                  },
                },
              },
              b4: {
                value: {
                  id: 'b4',
                  properties: {
                    title: [['Truncated ID Row']],
                    p_url: [['https://youtu.be/ZEWd2YV4Q']],
                    p_date: [['‣', [['d', { start_date: '2026-08-10' }]]]],
                  },
                },
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  const result = await fetchNotionDatabase(
    'https://example.notion.site/0123456789abcdef0123456789abcdef'
  );

  assert.equal(requests.length, 2);
  assert.deepEqual(result.allTags, ['AI', 'DeFi']);
  assert.deepEqual(result.allFormats, ['Lecture']);
  assert.equal(result.totalRows, 4);

  // Sorted newest first
  assert.equal(result.items[0].title, 'Newest Short');
  assert.equal(result.items[0].videoId, 'abcdefghijk');
  assert.equal(result.items[0].date, '2026-09-04');
  assert.deepEqual(result.items[0].tags, ['AI']);

  // Non-YouTube row preserved with null videoId for caller skip-count accounting
  assert.equal(result.items[1].title, 'No Video Row');
  assert.equal(result.items[1].youtubeUrl, null);
  assert.equal(result.items[1].videoId, null);

  // Truncated YouTube ID (<11 chars) rejected with invalidReason instead of queueing guaranteed failure
  assert.equal(result.items[2].title, 'Truncated ID Row');
  assert.equal(result.items[2].videoId, null);
  assert.equal(result.items[2].invalidReason, 'truncated_video_id');

  assert.equal(result.items[3].title, 'Old Stream');
  assert.equal(result.items[3].videoId, 'dQw4w9WgXcQ');
  assert.deepEqual(result.items[3].tags, ['AI', 'DeFi']);
  assert.equal(result.items[3].host, 'Alice');
});
