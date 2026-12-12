# 原生弹窗的打开与关闭

当 React 根据状态挂载一个 `<dialog>`、关闭即卸载时，可以复用 [useModalDialog](../components/use-modal-dialog.ts)。把返回的 `ref` 和 `onCancel` 传给同一个弹窗元素。标题、初始焦点、表单状态、按钮和允许关闭的时机仍由业务组件决定。

- 挂载时记录当前获得焦点的元素并调用 `showModal()`。内容更新时不重新打开。由浏览器管理背景不可交互及弹窗内的键盘导航。
- 仅处理本层的 `cancel` 事件。按 Esc 先阻止浏览器默认关闭，再请求业务组件关闭。嵌套弹窗通过 Portal 挂载时，同一个事件也可能到达父层。
- 卸载时关闭弹窗。先前的焦点元素仍在文档内时，用 `preventScroll` 归还焦点，避免视口跟随按钮跳动。这个 Hook 不锁定整页滚动，也不恢复已卸载组件里的草稿。

| 调用方 | 保留的交互 |
| --- | --- |
| [助手面板](../components/assistant/assistant-panels.tsx) | 点击面板外的遮罩可关闭。点击面板内空白处不关闭 |
| [助手表单](../components/assistant/assistant-screen.tsx) | 重命名等表单不接受遮罩关闭。Esc 只退出当前表单 |
| [社区弹窗](../components/community/community-media.tsx) | 继续挂载到 document.body。点击遮罩不取消编辑。关闭内层后，成长记录里的评论草稿仍在 |

[社区成长记录外层](../components/community/community-learning-dialog.tsx)在关闭时单独通知详情刷新一次。常驻的模型选择器、附件预览以及管理和工坊弹窗有独立的定位、忙碌保护或软键盘处理，修改时需按原交互验证。

## 浏览器回归

按[隔离浏览器说明](assistant-web.md#隔离浏览器验证)执行 `npm run test:assistant-all`。实际页面使用本机模拟数据。四个场景分别在桌面和手机视口运行。

- [助手场景](../tests/fixtures/assistant-dialog.mjs)从「会话与分支」打开「重命名」。核对 Tab、Esc、两种遮罩策略、触发按钮、消息草稿和历史滚动位置。整个过程不提交改名或消息。
- [社区场景](../tests/fixtures/community-dialog.mjs)从帖子打开「成长记录」，先写评论草稿，再打开「编辑帖子」。分别按 Esc 和点关闭按钮，确认仅关内层，焦点回到「编辑帖子」。第二次让按钮滚出可视区，确认父层没有随焦点跳动。最后关闭外层，只刷新一次详情。仅允许初始化时的模拟媒体会话 POST。
