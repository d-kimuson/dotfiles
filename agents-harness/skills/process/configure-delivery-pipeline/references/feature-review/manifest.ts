import type { FeatureManifest } from './schema.ts'

export const manifest: FeatureManifest = {
  feature: 'TASK_COMMENTS',
  title: 'タスクボード: タスクコメント',
  storageKey: 'taskboard-task-comments',
  baseUrl: 'https://taskboard.example.com',
  reviewPages: 'prototype/model-review.html',
  apps: [
    {
      id: 'web',
      name: 'タスクボード',
      actor: 'チームメンバー',
      screens: [
        {
          id: 'task-list',
          title: 'タスク一覧',
          route: '/',
          path: '/',
          description: '変更点: 各行にタスクのコメント件数を表示する。',
        },
        {
          id: 'task-detail',
          title: 'タスク詳細',
          route: '/tasks/$taskId',
          path: '/tasks/t-1',
          description: '変更点: 説明の下にコメントスレッドと入力欄を表示する。',
          actions: [
            {
              id: 'sample-reply',
              label: '返信の例を入力する',
              fill: { "textarea[name='body']": 'はい、税額リクエストにクーポンコードを含めます。API 仕様を更新します。' },
            },
          ],
        },
        { id: 'members', title: 'メンバー', route: '/members', path: '/members', stub: true },
        { id: 'settings', title: '設定', route: '/settings', path: '/settings', stub: true },
      ],
    },
  ],
  activities: [
    {
      id: 'discuss',
      name: 'タスクについて話し合う',
      stories: [
        {
          id: 'answer-question',
          name: '自分のタスクへの質問に答える',
          description: '自分が担当するタスクにチームメイトが質問した。そのタスクを見つけて、タスクの中で答える。',
          steps: [
            {
              id: 'spot-discussion',
              name: '新しいコメントのあるタスクを見つける',
              situation: '月曜の朝、朝会の前にタスク一覧を確認している。',
              screen: 'task-list',
            },
            { id: 'read-thread', name: 'タスクのスレッドを読む', screen: 'task-detail' },
            {
              id: 'reply',
              name: 'スレッドで返信する',
              description: 'アクション「返信の例を入力する」を実行し、「コメントする」を押す。',
              screen: 'task-detail',
            },
          ],
        },
      ],
    },
  ],
}
