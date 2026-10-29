import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedTags, toggleTag, savedFilters } from '../frontend/src/tag-filters.ts';

test('tag combinations keep exact unicode names, commas and legacy links', () => {
  const params = new URLSearchParams('tag=AI&tags=科普+%26+资料&tags=with%2Ccomma&tags=AI&offset=48');
  assert.deepEqual(selectedTags(params), ['AI', '科普 & 资料', 'with,comma']);
  const next = toggleTag(params, '科普 & 资料');
  assert.deepEqual(selectedTags(next), ['AI', 'with,comma']);
  assert.equal(next.has('offset'), false);
  assert.equal(params.get('offset'), '48');
});
test('saved views keep all tags, mode and filters without freezing a page', () => {
  const params = new URLSearchParams('tags=AI&tags=设计&tag_mode=any&platform=wechat&offset=48&limit=48&past_days=30');
  assert.deepEqual(savedFilters(params), { tags: ['AI', '设计'], tag_mode: 'any', platform: 'wechat', past_days: '30' });
});
