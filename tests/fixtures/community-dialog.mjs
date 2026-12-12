import assert from 'node:assert/strict';

const actor = {id: '900001', displayName: '隔离画友'};
const legacyId = '00000000-0000-4000-8000-000000000091';
const author = {id: Number(actor.id), role: 'user', username: 'isolated', nickname: actor.displayName,
  avatar: '', createTime: '2026-01-01 00:00:00'};
const v2 = '/api/community/v2/api';
const mediaSession = v2 + '/media-session';
const detail = v2 + '/posts/7';
const legacy = '/api/community/posts/' + legacyId;
const envelope = data => ({code: 200, message: 'ok', data});

// The V2 detail view links to an editable legacy post inside the growth dialog.
export function communityDialogResponse(method, url) {
  const path = url.pathname;
  if (method === 'POST' && path === mediaSession) return envelope({});
  if (method !== 'GET') return undefined;
  switch (path) {
    case v2 + '/user/profile': return envelope(author);
    case v2 + '/coins/wallet': return envelope({balance: 0});
    case v2 + '/notifications': return envelope({unread: 0, items: []});
    case v2 + '/tags': return envelope([]);
    case v2 + '/posts': return envelope({items: [], hasMore: false});
    case v2 + '/v2/rooms/public': return envelope({items: []});
    case detail:
      return envelope({post: {id: 7, legacyId, hasGrowth: true, author, content: '山水练习', images: [], tags: [],
        likeCount: 0, commentCount: 0, coinCount: 0, createTime: author.createTime}, comments: []});
    case '/api/community/capabilities':
      return {contractVersion: 1, actor, posts: true, galleryReferences: false, growth: true};
    case legacy:
      return {id: legacyId, kind: 'discussion', canEdit: true, author: actor, title: '山水练习',
        content: '先勾轮廓，再分层积墨。\n'.repeat(32), createdAt: '2026-01-01T00:00:00Z',
        likeCount: 0, commentCount: 0, liked: false, favorited: false, galleryReference: null};
    case legacy + '/comments': return {items: [], page: 0, hasNext: false};
    default: return undefined;
  }
}

export async function checkCommunityDialog({page, state, record, shot}) {
  const growth = page.getByRole('button', {name: '成长记录', exact: true});
  const outer = page.getByRole('dialog', {name: '作品成长记录', exact: true});
  const edit = outer.getByRole('button', {name: '编辑帖子', exact: true});
  const editor = page.getByRole('dialog', {name: '编辑你的分享', exact: true});
  const comment = outer.locator('#community-comment');
  const draft = '未发送的评论草稿';
  await page.evaluate(() => {
    window.growthUpdates = [];
    window.addEventListener('artlive:community-growth-updated', event => window.growthUpdates.push(event.detail));
  });
  await growth.click();
  await comment.fill(draft);
  await edit.evaluate(button => button.scrollIntoView({block: 'center', behavior: 'instant'}));
  await edit.focus();
  const scroll = await outer.evaluate(dialog => dialog.scrollTop);
  assert.ok(scroll > 0, 'Exercise a genuinely scrolled parent dialog');

  record.parentScroll = {};
  for (const method of ['Escape', 'button']) {
    const trigger = await edit.elementHandle();
    await page.keyboard.press('Enter');
    await editor.waitFor();
    assert.ok(await editor.evaluate(dialog => dialog.matches(':modal') && dialog.contains(document.activeElement)));
    await page.keyboard.press('Tab');
    assert.ok(await editor.evaluate(dialog => dialog.contains(document.activeElement)));
    if (method === 'Escape') {
      const box = await editor.boundingBox();
      assert.ok(box && box.x > 1, 'A backdrop target must be outside the dialog');
      await page.mouse.click(1, box.y + box.height / 2);
      assert.ok(await editor.isVisible(), 'Community edits survive a backdrop click');
      await shot('nested');
      await page.keyboard.press('Escape');
    } else {
      // The parent may move while a nested dialog is open. Focus must not undo that scroll.
      await outer.evaluate(dialog => {dialog.scrollTop = 1;});
      assert.ok(await edit.evaluate(button => button.getBoundingClientRect().top > window.innerHeight));
      await editor.getByRole('button', {name: '关闭', exact: true}).click();
    }
    await editor.waitFor({state: 'detached'});
    await page.waitForFunction(el => el === document.activeElement, trigger);
    assert.ok(await edit.evaluate(button => button === document.activeElement));
    assert.equal(await comment.inputValue(), draft);
    const restored = await outer.evaluate(dialog => dialog.scrollTop);
    record.parentScroll[method] = {before: method === 'Escape' ? scroll : 1, after: restored};
    assert.equal(restored, record.parentScroll[method].before);
    assert.deepEqual(await page.evaluate(() => window.growthUpdates), []);
  }

  await shot('restored');
  await page.keyboard.press('Escape');
  await outer.waitFor({state: 'detached'});
  await growth.waitFor();
  assert.deepEqual(await page.evaluate(() => window.growthUpdates), [legacyId]);
  assert.deepEqual(state.writes, [], 'No Core mutations');
  assert.equal(record.communityRequests.filter(request => request.path === detail).length, 2);
  assert.deepEqual(record.communityRequests.filter(request => request.method !== 'GET'),
    [{method: 'POST', path: mediaSession}], 'Only the initial simulated media session may be created');
}
