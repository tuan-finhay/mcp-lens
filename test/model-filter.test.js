import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleModels} from '../public/providers.js';

test('compact model picker filters media IDs without hiding chat names containing similar letters',()=>{
  const chat=['gpt-6-luna','org/olive','deliver-chat','gpt-4o-mini'];
  const media=['tts-1-hd','gpt-4o-mini-tts','gpt-live-1.1','gpt-live-transcribe',
    'models/gemini-live-2.5-flash','vendor/TTSv2','azure:real-time','org.audio.preview',
    'gpt-realtime-mini','speech-to-text','video_gen','voice-2'];
  const models=[...chat,...media];
  assert.deepEqual(visibleModels({models}),chat);
  assert.deepEqual(visibleModels({models},true),models);
  assert.deepEqual(visibleModels({models},true,'GPT-LIVE'),media.slice(2,4));
  assert.deepEqual(visibleModels({models},false,'GPT-LIVE'),[]);
});
