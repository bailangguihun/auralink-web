import assert from 'node:assert/strict';

export async function checkAssistantDialog({page, dialog, state, record, shot}) {
  const draft = page.getByRole('textbox', {name: '消息', exact: true});
  const history = page.getByRole('region', {name: '对话历史'});
  const trigger = page.getByRole('button', {name: '会话与分支', exact: true});
  const panel = dialog('会话与分支');
  const rename = panel.getByRole('button', {name: '重命名', exact: true});
  const inner = dialog('重命名会话');
  const text = '尚未发送的草稿';
  await draft.fill(text);
  await trigger.focus();
  const before = await history.evaluate(el => {
    el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2);
    return el.scrollTop;
  });
  assert.ok(before > 0);
  await page.keyboard.press('Enter');
  await panel.waitFor();
  await rename.focus();
  await page.keyboard.press('Enter');
  await inner.waitFor();
  assert.equal(await page.locator('dialog:modal').count(), 2);
  await inner.getByRole('textbox').fill('尚未提交的新标题');
  await page.keyboard.press('Tab');
  assert.ok(await inner.evaluate(el => el.contains(document.activeElement)));
  await shot('nested');
  await page.mouse.click(2, 2);
  assert.ok(await inner.isVisible(), 'Form ignores backdrop clicks');
  await page.keyboard.press('Escape');
  await inner.waitFor({state: 'detached'});
  assert.ok(await panel.isVisible());
  assert.ok(await rename.evaluate(el => el === document.activeElement), 'Return focus to rename');
  await page.keyboard.press('Escape');
  await panel.waitFor({state: 'detached'});
  assert.ok(await trigger.evaluate(el => el === document.activeElement), 'Return focus to panel trigger');
  await trigger.press('Enter');
  await panel.waitFor();
  await page.mouse.click(2, 2);
  await panel.waitFor({state: 'detached'});
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  assert.equal(await draft.inputValue(), text);
  const after = await history.evaluate(el => el.scrollTop);
  record.historyScroll = {before, after};
  assert.equal(after, before);
  assert.deepEqual(state.writes, [], 'No rename, send or other mutation');
}
