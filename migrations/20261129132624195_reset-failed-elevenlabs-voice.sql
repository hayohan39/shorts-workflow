-- 2026-11-29 내레이션 기본을 Google Chirp 3 HD 로 바꾼다(ManyMotions 편집 에이전트 장애로 ElevenLabs 내레이션이 안 됨).
-- ElevenLabs 로 시도했다가 내레이션을 하나도 못 받은 쇼츠는 고른 목소리를 비워, 화면이 새 기본(Chirp)으로 열리게 한다.
-- 이미 ElevenLabs 내레이션이 있는 쇼츠는 그대로 둔다.
update episodes
   set voice_id = null, voice_model = null
 where voice_model like 'eleven%'
   and not exists (select 1 from assets where assets.episode_id = episodes.id and assets.kind = 'voice');
