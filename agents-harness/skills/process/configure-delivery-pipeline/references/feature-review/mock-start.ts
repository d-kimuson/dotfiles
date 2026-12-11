import { defineNetwork, InterceptorSource } from 'msw/experimental'
import { FetchInterceptor } from '@mswjs/interceptors/fetch'
import { handlers } from './handlers.ts'

/**
 * このウィンドウの `fetch` を差し替えてバックエンドをモックする。Service Worker を登録しないので、
 * Worker が動かない場所 (Claude Artifact のサンドボックス化されたフレーム) でも動く。
 */
export const startMocking = async (): Promise<void> => {
  const network = defineNetwork({
    sources: [new InterceptorSource({ interceptors: [new FetchInterceptor()] })],
    handlers,
    onUnhandledFrame: 'bypass',
  })
  await network.enable()
}
