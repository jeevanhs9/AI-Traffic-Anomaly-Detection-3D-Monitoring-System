import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let shouldPersistDetectionSource

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ shouldPersistDetectionSource } = await vite.ssrLoadModule('/src/services/detectionProvider.ts'))
})

after(async () => {
  await vite?.close()
})

test('validation sources never persist into live application histories', () => {
  assert.equal(shouldPersistDetectionSource('real_world_video_test'), false)
  assert.equal(shouldPersistDetectionSource('webcam_validation'), false)
  assert.equal(shouldPersistDetectionSource('webcam'), true)
  assert.equal(shouldPersistDetectionSource('uploaded_video'), true)
})
